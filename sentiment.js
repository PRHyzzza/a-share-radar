'use strict';
const {validDate} = require('./rotation');
const pageLevels=['one','two','three','four','five_plus'];
function count(n) {
  if(!Number.isSafeInteger(n)||n<0) throw Error('涨停统计家数无效。');
  return n;
}
function ratio(n) {
  if(n===null) return null;
  if(!Number.isFinite(n)||n<0||n>1) throw Error('涨停统计比例无效。');
  return n;
}
function boards(data) {
  if(!validDate(data?.trade_date) || !Number.isSafeInteger(data.timestamp) || data.timestamp<=0 ||
     !Array.isArray(data.page_boards) || !Array.isArray(data.exact_boards))
    throw Error('同花顺涨停统计格式异常。');
  const map=new Map();
  for(const row of data.page_boards) {
    if(!pageLevels.includes(row?.board_level)||map.has(row.board_level)) throw Error('连板档位无效或重复。');
    map.set(row.board_level,row);
  }
  const levels=pageLevels.map((key,i)=>{
    const row=map.get(key);
    return {level:i+1,count:row?count(row.stock_count):null,rate:row?ratio(row.promotion_rate):null};
  });
  let highest=null;
  for(const row of data.exact_boards) {
    if(!Number.isSafeInteger(row?.board_num)||row.board_num<1) throw Error('精确连板高度无效。');
    if(count(row.stock_count)>0) highest=Math.max(highest??0,row.board_num);
  }
  return {date:data.trade_date,timestamp:data.timestamp,sealed:count(data.limit_up_stock_count),
    opened:count(data.open_stock_count),touched:count(data.touched_limit_up_stock_count),
    sealRate:ratio(data.seal_rate),levels,highest};
}
function binIndex(p) {
  if(p===0) return 4;
  const a=Math.abs(p), step=a>=7?4:a>=5?3:a>=3?2:1;
  return 4+Math.sign(p)*step;
}
function breadth(rows) {
  const seen=new Set(), changes=[], bins=Array(9).fill(0);
  let turnover=0,up=0,down=0;
  for(const row of rows) {
    const p=row?.price_change_ratio_pct;
    if(typeof row?.thscode!=='string' || !row.thscode || seen.has(row.thscode) ||
       !Number.isFinite(p) || !Number.isFinite(row.volume) || row.volume<=0) continue;
    seen.add(row.thscode);
    bins[binIndex(p)]++;
    changes.push(p);
    if(p>0) up++;
    if(p<0) down++;
    // Incomplete amounts should not be displayed as full-market turnover.
    if(!Number.isFinite(row.turnover) || row.turnover<0) turnover=null;
    else if(turnover!==null) turnover+=row.turnover;
  }
  const total=changes.length;
  if(!total) throw Error('快照中暂无有效成交记录。');
  changes.sort((a,b)=>a-b);
  const median=(changes[Math.floor((total-1)/2)]+changes[Math.floor(total/2)])/2;
  return {total,up,down,flat:total-up-down,median,turnover,bins};
}
module.exports={boards,breadth};
