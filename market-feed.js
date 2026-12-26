'use strict';
const {fuyaoData,shDate,windowAt} = require('./providers');
const {validDate} = require('./rotation');
const {boards,breadth} = require('./sentiment');
const limitPath = 'a-share/special-data/limit-up-statistics';

async function scanMarket(call) {
  const rows = [], codes = new Set();
  let total, date, timestamp=0;
  // Use the actual number of returned rows, including suspended stocks.
  for(let page=0;page<80;page++) {
    const data = await call('a-share/prices/snapshot',{limit:1000,offset:rows.length},'全市场快照');
    if(!Number.isSafeInteger(data?.total) || data.total<=0 ||
       !Array.isArray(data.item) || !data.item.length ||
       !Number.isSafeInteger(data.timestamp) || data.timestamp<=0)
      throw Error('全市场快照不完整。');
    total ??= data.total;
    date ??= shDate(data.timestamp);
    if(total!==data.total || shDate(data.timestamp)!==date || rows.length+data.item.length>total)
      throw Error('快照分页跨日或股票总数变化，请重新同步。');
    for(const row of data.item) {
      if(!row?.thscode || codes.has(row.thscode)) throw Error('快照分页缺少代码或重复，请重新同步。');
      codes.add(row.thscode);
      rows.push(row);
    }
    timestamp=Math.max(timestamp,data.timestamp);
    if(rows.length===total) return {...breadth(rows),date,timestamp,universe:total};
  }
  throw Error('快照分页超过上限，未使用不完整数据。');
}

function client(key,get,timeout) {
  const signal=AbortSignal.timeout(timeout);
  return (path,params,kind)=>fuyaoData(key,path,params,kind,signal,get);
}

async function sentiment(key,get) {
  const call=client(key,get,25000);
  let board=null, market=null;
  const warnings=[];
  try {
    board=boards(await call(limitPath,{},'涨停统计'));
  } catch(error) {
    // A missing capability need not block other capabilities. Stop on auth or rate limits.
    if(![2003,3002,5002,5003].includes(error.fuyaoCode)) throw error;
    warnings.push(error.message);
  }
  try {
    market=await scanMarket(call);
  } catch(error) {
    if(!board) throw error;
    warnings.push(/^[\u4e00-\u9fff]/.test(error.message)?error.message:'快照获取失败。');
  }
  if(board && market && board.date!==market.date)
    warnings.push('涨停统计与快照日期不同，分别展示，暂不计算综合温度。');
  return {board,market,warnings};
}

// Only fetch historical breadth-independent statistics on explicit demand.
async function history(key,get,now=Date.now()) {
  const call=client(key,get,40000);
  const {end}=windowAt(now);
  const compact=ms=>shDate(ms).replaceAll('-','');
  const data=await call('a-share/calendar/trading-days',{
    start_date:compact(end-45*86400000),end_date:compact(end)
  },'交易日历');
  if(!Array.isArray(data?.item)) throw Error('交易日历格式异常。');
  const dates=[...new Set(data.item.map(i=>String(i?.date).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3')))]
    .filter(d=>validDate(d) && d<=shDate(end)).sort().slice(-10);
  if(!dates.length) throw Error('暂无可用交易日。');
  const days=[];
  for(const date of dates) {
    const row=boards(await call(limitPath,{date},'涨停统计'));
    if(row.date!==date) throw Error('历史统计日期与请求不一致。');
    days.push(row);
  }
  return {days};
}
module.exports={sentiment,history};
