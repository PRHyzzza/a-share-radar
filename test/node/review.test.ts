import test from 'node:test';
import assert from 'node:assert/strict';
import {loadFeedback} from '../../server/feedback.ts';
import {sharedTape} from '../../server/market-feed.ts';
import {parseTradingDates} from '../../server/providers.ts';
import {demoPools} from '../../src/shared/limit-pools.ts';
import {readFeedback, aggregateFeedback} from '../../src/shared/feedback.ts';
import {parseLadderPayload, ladderPromotions} from '../../src/shared/ladder.ts';
import {parseLadder} from '../../server/ladder.ts';

const date = '2026-12-25', previous = '2026-12-24', before = '2026-12-23';
const now = Date.parse(date + 'T15:15:00+08:00');
const ok = (data: unknown) => ({code:0, data});
function sources() {
  return {
    tape: sharedTape('test', async url => url.includes('trading-days')
      ? ok({item:[before, previous, date].map(date=>({date}))})
      : ok({timestamp:now,total:1,item:[{thscode:'600001.SH',volume:10,price_change_ratio_pct:0,turnover:10}]})),
    pool: async (day:string, kind:'up'|'break'|'down') => demoPools(day)[kind],
    ladder: async () => ({timestamp:now,days:[date,previous,before].map(date => ({date, stocks:[]}))})
  };
}

test('Live closed/final auctions retain valid zero, and no trades or incomplete rows never enter means', async () => {
  const result = await loadFeedback('test',date,sources(),async () => ok({
    auction_phase:'closed',data_status:'final',timestamp:now,
    item:[{thscode:'600001.SH',auction_pct:0,auction_volume:50},
      {thscode:'000002.SZ',auction_pct:10,auction_volume:null},
      {thscode:'600003.SH',auction_pct:9,auction_volume:0},
      {thscode:'300004.SZ',auction_pct:3,auction_volume:10}]
  }),now);
  assert.deepEqual(aggregateFeedback(result).sealedAuction,{valid:2,total:6,value:1.5,available:true});
  assert.match(result.warnings.join(' '), /涨停池.*天梯/);
  for(const auction_phase of ['live','closed']){
    const invalid=await loadFeedback('test',date,sources(),async()=>ok({
      auction_phase,data_status:'final',timestamp:auction_phase==='closed'?now-86400000:now,
      item:[{thscode:'600001.SH',auction_pct:1,auction_volume:50}]
    }),now);
    assert.equal(invalid.sealed?.[0].auction,null);
  }
});

test('Missing auction volume cannot be treated as a confirmed trade', async () => {
  const data=await loadFeedback('test',date,sources(),async()=>ok({
    auction_phase:'final',data_status:'ready',timestamp:now,
    item:[{thscode:'600001.SH',auction_pct:1,auction_volume:null},{thscode:'600003.SH',auction_pct:2,auction_volume:-1}]
  }),now);
  assert.equal(aggregateFeedback(data).sealedAuction.valid,0);
  for(const previous of [date,'2026-12-28','2026-02-30',''])
    assert.equal(readFeedback({...data,previous},date),null);
});

test('Malformed session dates cannot silently select an older trading day',async()=>{
  for(const bad of [{date:'20260230'}, {date:'20261224',date_ms:Date.parse(date+'T00:00:00+08:00')}]){
    const item=[{date:before},bad,{date}];
    assert.throws(()=>parseTradingDates({item}),/交易日历/);
    const tape=await sharedTape('test',async raw=>raw.includes('trading-days')?ok({item}):
      ok({timestamp:now,total:1,item:[{thscode:'A',volume:10,turnover:1,price_change_ratio_pct:0}]}))();
    assert.equal(tape.market.calendarVerified,false);
  }
});

test('Latest ladder outcomes stay unknown, missing sessions cannot look like complete data',()=>{
  const stock={code:'000001.SZ',name:'甲',level:2,next:true};
  const days=[{date,stocks:[stock]}, {date:previous,stocks:[{...stock,next:false}]}];
  const result=parseLadderPayload({timestamp:now,days})!;
  assert.equal(result.days[0].stocks[0].next,null);
  const stat=ladderPromotions(days).find(s=>s.tier==='two_board')!;
  assert.deepEqual([stat.sample,stat.broken,stat.rate,stat.unknown],[1,1,0,1]);
  assert.throws(()=>parseLadder({timestamp:now,window:{length:2,date_list:[date,previous]},
    item:[{date,boards:{two_board:[]}}]}),/不完整/);
  assert.throws(()=>parseLadder({timestamp:now,window:{length:1,date_list:['20261228']},
    item:[{date:'20261228',boards:{}}]}),/就绪日期/);
});

test('A pre-open page blocks feedback, and contradictory previous-day cohorts cannot double-count a stock',async()=>{
  const deps=sources();
  const tape=await deps.tape();
  await assert.rejects(loadFeedback('test',date,{...deps,tape:async()=>({
    ...tape,market:{...tape.market,earliestTimestamp:Date.parse(date+'T09:24:59+08:00')}
  })},undefined,now),/开盘行情/);
  const result=await loadFeedback('test',date,{...deps,ladder:async()=>({timestamp:now,days:[
    {date,stocks:[]},{date:previous,stocks:[]},
    {date:before,stocks:[{code:'600001.SH',name:'冲突样本',level:2,next:false}]}
  ]})},undefined,now+86400000);
  assert.equal(result.failed,null);
  assert.match(result.warnings.join(' '),/断板名单.*冲突/);
  assert.equal(result.sealed?.[0].change,0);
});
