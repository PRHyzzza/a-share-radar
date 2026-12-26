'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'),vm=require('node:vm');
const {boards,breadth}=require('../sentiment');
const {sentiment,history}=require('../market-feed');
const {createServer}=require('../server');
const now=Date.parse('2026-12-08T15:30:00+08:00');
const b={timestamp:now,trade_date:'2026-12-08',seal_rate:0.6,limit_up_stock_count:6,
  open_stock_count:4,touched_limit_up_stock_count:10,page_boards:[
    {board_level:'one',stock_count:3,promotion_rate:null},
    {board_level:'two',stock_count:2,promotion_rate:0},
    {board_level:'five_plus',stock_count:1,promotion_rate:0.5}
  ],exact_boards:[{board_num:7,stock_count:1},{board_num:9,stock_count:0}]};
const ok=data=>({code:0,data});
const row=(v,i)=>({thscode:i+'.SH',volume:120,price_change_ratio_pct:v,turnover:123});
const market={total:4,item:[-3,0,1,7].map(row),timestamp:now};
const boardPath='/api/a-share/special-data/limit-up-statistics';
const pricePath='/api/a-share/prices/snapshot';
test('Board tiers preserve nulls, true zero, decimal rates and exact heights',()=>{
  const out=boards(b);
  assert.equal(out.sealRate,.6);
  assert.deepEqual(out.levels.map(l=>l.rate),[null,0,null,null,.5]);
  assert.deepEqual(out.levels.map(l=>l.count),[3,2,null,null,1]);
  assert.equal(out.highest,7);
  assert.equal(boards({...b,exact_boards:[]}).highest,null);
  assert.equal(boards({...b,seal_rate:null}).sealRate,null);
  for(const bad of [{trade_date:'2026-02-30'},{seal_rate:72},{open_stock_count:-2},{page_boards:[b.page_boards[0],b.page_boards[0]]}])
    assert.throws(()=>boards({...b,...bad}));
});
test('Distribution endpoints are symmetric. Exclude suspensions and avoid duplicate volume',()=>{
  const rows=[-7,-5,-3,-1,0,.01,3,5,7].map(row);
  const out=breadth([...rows,rows[3],{...row(7,9),volume:0},row(null,10)]);
  assert.deepEqual(out.bins,Array(9).fill(1));
  assert.deepEqual([out.up,out.flat,out.down,out.total,out.median,out.turnover],[4,1,4,9,0,1107]);
  assert.equal(breadth(market.item).median,.5);
  assert.equal(breadth([{...row(1,8),turnover:null}]).turnover,null);
  assert.throws(()=>breadth([]),/暂无/);
});
test('Full market pagination uses header auth and emits aggregates only',async()=>{
  const calls=[];
  const result=await sentiment('private-test',async(raw,headers)=>{
    const url=new URL(raw);
    assert.equal(url.origin,'https://fuyao.aicubes.cn');
    assert.equal(headers['X-api-key'],'private-test');
    assert.ok(!raw.includes('private-test'));
    if(url.pathname===boardPath) return ok(b);
    assert.equal(url.pathname,pricePath);
    const offset=Number(url.searchParams.get('offset'));
    calls.push(offset);
    return ok({...market,item:market.item.slice(offset,offset+2)});
  });
  assert.deepEqual(calls,[0,2]);
  assert.equal(result.market.total,4);
  assert.equal(result.board.date,result.market.date);
  assert.doesNotMatch(JSON.stringify(result),/private-test|thscode/);
  assert.deepEqual(result.warnings,[]);
});
test('No false breadth for incomplete or repeated pages, no composed data on date mismatch',async()=>{
  for(const snapshot of [{...market,item:[]},{...market,item:market.item.slice(0,2)}]) {
    const out=await sentiment('test',async url=>ok(url.endsWith(boardPath)?b:snapshot));
    assert.equal(out.board.sealed,6);
    assert.equal(out.market,null);
    assert.equal(out.warnings.length,1);
  }
  const out=await sentiment('test',async url=>ok(url.endsWith(boardPath)?b:{...market,timestamp:now-86400000}));
  assert.match(out.warnings[0],/日期不同/);
});
test('Stop on authentication or quota errors. Capability failures isolate the unavailable panel',async()=>{
  for(const code of [2001,4001]) {
    let calls=0;
    await assert.rejects(sentiment('test',async()=>{calls++;return {code,message:'private-test'};}),e=>!e.message.includes('private-test'));
    assert.equal(calls,1);
  }
  const out=await sentiment('test',async url=>url.endsWith(boardPath)?{code:2003}:ok(market));
  assert.equal(out.board,null);assert.equal(out.market.up,2);
  assert.match(out.warnings[0],/缺少行情权限/);
});
test('History uses completed sessions, checks dates and caps calls',async()=>{
  let calls=0;
  const mock=async raw=>{
    calls++;
    const url=new URL(raw);
    if(url.pathname.includes('trading-days')) {
      assert.equal(url.searchParams.get('end_date'),'20261207');
      return ok({item:['20261120','20261123','20261124','20261125','20261126','20261127','20261130','20261201','20261202','20261203','20261204','20261207','20261208'].map(date=>({date}))});
    }
    assert.equal(url.pathname,boardPath);
    return ok({...b,trade_date:url.searchParams.get('date')});
  };
  const out=await history('test',mock,now-3600000);
  assert.equal(calls,11); assert.equal(out.days.length,10);
  assert.equal(out.days.at(-1).date,'2026-12-07');
  await assert.rejects(history('test',async raw=>raw.includes('trading-days')?mock(raw):ok(b),now-3600000),/日期与请求/);
});
test('Local endpoints protect server files, verify origin, deduplicate loads and retry after failure',async t=>{
  let calls=0;
  const app=createServer(new Map([['sentiment',async()=>{if(++calls===1) throw Error('private-test');return {board:boards(b)};}]]));
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const origin='http://127.0.0.1:'+app.address().port;
  for(const f of ['sentiment.html','sentiment-view.js','sentiment.css']) assert.equal((await fetch(origin+'/'+f)).status,200);
  for(const f of ['market-feed.js','sentiment.js','.env']) assert.equal((await fetch(origin+'/'+f)).status,404);
  const send=from=>fetch(origin+'/api/sentiment',{method:'POST',headers:{origin:from,'X-Market-Action':'sync'}});
  assert.equal((await send('https://untrusted.invalid')).status,403);
  assert.equal(calls,0);
  const failure=await send(origin);
  assert.equal(failure.status,502);assert.doesNotMatch(await failure.text(),/private-test/);
  const reloads=await Promise.all([send(origin),send(origin)]);
  assert.equal(calls,2);assert.equal((await reloads[0].json()).board.sealed,6);
});
function view(protocol,fetch) {
  const elements={};
  const el=id=>elements[id]??={clientWidth:500,classList:{toggle(){}},setAttribute(){},replaceChildren(){this.innerHTML='';},querySelector:el,querySelectorAll:()=>[],append(){}};
  const ui=vm.createContext({document:{getElementById:el,querySelector:el,querySelectorAll:()=>[],createElement:el},window:{addEventListener(){}},location:{protocol},AbortSignal,fetch});
  const run=code=>vm.runInContext(code,ui);
  const ready=run(fs.readFileSync(path.join(__dirname,'../sentiment-view.js'),'utf8'));
  return {el,run,ready,ui};
}
test('Offline view renders demo charts. Never combine missing or cross-date statistics',async()=>{
  const {run,el,ui}=view('file:',()=>assert.fail());
  assert.equal(run('days.length'),10);assert.equal(run('scoreOf(state)'),69);
  assert.match(el('dial').innerHTML,/svg/);
  assert.match(el('trend').innerHTML,/rect/);
  run("mode='rate';renderTrend()");
  assert.match(el('trend').innerHTML,/circle/);
  ui.live=await sentiment('test',async raw=>ok(raw.endsWith(boardPath)?b:market));
  assert.equal(run('scoreOf(live)'),54);
  assert.equal(run("scoreOf({...live,board:{...live.board,date:'2026-12-07'}})"),null);
  assert.equal(run('scoreOf({...live,board:null})'),null);
  assert.equal(run('scoreOf({...live,market:null})'),null);
});
test('View calls the HTTP API on entry, recovers from errors and requests history only on demand',async t=>{
  let attempts=0,offline=false;
  const calls=[];
  const loaders=new Map([
    ['sentiment',async()=>{
      if(++attempts===1) throw Error('行情请求超时。');
      return sentiment('test',async raw=>ok(raw.endsWith(boardPath)?b:market));
    }],
    ['sentiment/history',async()=>({days:[boards(b)]})]
  ]);
  const app=createServer(loaders);
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const origin='http://127.0.0.1:'+app.address().port;
  const {run,el,ready}=view('http:',async (route,options)=>{
    calls.push(route);
    if(offline) throw Error('offline');
    return fetch(origin+route,{...options,headers:{...options.headers,origin}});
  });
  await ready;
  assert.equal(el('sample').hidden,false);
  assert.match(el('issue').textContent,/超时/);
  assert.equal(run('state'),undefined);
  await el('refresh').onclick();
  assert.equal(run('scoreOf(state)'),54);
  assert.equal(el('feedName').textContent,'同花顺扶摇');
  assert.deepEqual(calls,['/api/sentiment','/api/sentiment']);
  await el('loadHistory').onclick();
  assert.equal(calls.at(-1),'/api/sentiment/history');
  assert.equal(run('days.length'),1);
  assert.equal(el('historyPrompt').hidden,true);
  offline=true;
  await el('refresh').onclick();
  assert.match(el('message').textContent,/保留/);
  assert.equal(run('scoreOf(state)'),54);
  assert.equal(run('demo'),false);
});
