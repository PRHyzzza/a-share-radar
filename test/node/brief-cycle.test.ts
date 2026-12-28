import test from 'node:test';
import assert from 'node:assert/strict';
import {cycleTimeline, displayChange} from '../../src/shared/brief-cycle.ts';
import type {CycleDay, Phase} from '../../src/shared/brief-cycle.ts';
import type {StyleData} from '../../src/shared/style-data.ts';
import type {BoardStats, MarketSnapshot} from '../../src/shared/types.ts';

const BENCHMARK = '000300.SH';

interface BoardSpec {sealed: number; rate: number | null; highest?: number | null}
interface MarketSpec {up: number; total?: number; calendarVerified?: boolean}

const day = (i: number): string =>
  new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);

function closesFrom(returns: number[], start = 100): number[] {
  const closes = [start];
  for (const r of returns) closes.push(closes[closes.length - 1] * (1 + r / 100));
  return closes;
}

function makeBoard(date: string, sealed: number, sealRate: number | null, highest: number | null): BoardStats {
  return {date, timestamp: 1, sealed, opened: 0, touched: 0, sealRate, levels: [], highest};
}

function makeMarket(date: string, up: number, total: number, calendarVerified?: boolean): MarketSnapshot {
  return {
    date, timestamp: 1, universe: total, total, up, down: total - up, flat: 0,
    median: 0, turnover: null, bins: [], calendarVerified
  };
}

function buildFromCloses(
  closes: (number | null)[],
  boardsSpec: Record<number, BoardSpec> = {},
  marketsSpec: Record<number, MarketSpec> = {}
) {
  const dates = closes.map((_, i) => day(i));
  const styles: StyleData = {dates, prices: {[BENCHMARK]: closes}};
  const boards = new Map<string, BoardStats>();
  for (const i of Object.keys(boardsSpec).map(Number)) {
    const spec = boardsSpec[i], date = dates[i];
    const highest = spec.highest === undefined ? 3 : spec.highest;
    boards.set(date, makeBoard(date, spec.sealed, spec.rate, highest));
  }
  const markets = new Map<string, MarketSnapshot>();
  for (const i of Object.keys(marketsSpec).map(Number)) {
    const spec = marketsSpec[i], date = dates[i];
    markets.set(date, makeMarket(date, spec.up, spec.total ?? 100, spec.calendarVerified ?? true));
  }
  return {dates, styles, boards, markets};
}

function build(
  returns: number[],
  boardsSpec: Record<number, BoardSpec> = {},
  marketsSpec: Record<number, MarketSpec> = {}
) {
  return buildFromCloses(closesFrom(returns), boardsSpec, marketsSpec);
}

function runCloses(
  closes: (number | null)[],
  boardsSpec: Record<number, BoardSpec>,
  marketsSpec: Record<number, MarketSpec> = {}
): CycleDay {
  const {styles, boards, markets} = buildFromCloses(closes, boardsSpec, marketsSpec);
  const days = cycleTimeline(styles, boards, markets);
  return days[days.length - 1];
}

function lastDay(
  returns: number[],
  boardsSpec: Record<number, BoardSpec>,
  marketsSpec: Record<number, MarketSpec> = {}
): CycleDay {
  return runCloses(closesFrom(returns), boardsSpec, marketsSpec);
}

function near(actual: number | null, expected: number, message = ''): void {
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-6,
    `${message} 期望 ${expected}，实际 ${actual}`);
}

test('七个阶段均可达、互斥且给出指标依据', () => {
  const scenarios: [Phase, number[], Record<number, BoardSpec>][] = [
    ['冰点', [0, 0, 0, -1.5], {4: {sealed: 20, rate: 0.5}}],
    ['修复', [0, -0.6, -0.6, 0], {3: {sealed: 45, rate: 0.7}, 4: {sealed: 45, rate: 0.7}}],
    ['启动', [0, 0, 0, 0.3], {3: {sealed: 35, rate: 0.65}, 4: {sealed: 45, rate: 0.7}}],
    ['主升', [0, 0, 0, 0.6], {4: {sealed: 60, rate: 0.8}}],
    ['高潮', [0, 0, 0, 1.2], {4: {sealed: 90, rate: 0.9}}],
    ['分歧', [0, 0, 0, 0], {4: {sealed: 60, rate: 0.8}}],
    ['退潮', [0, 0, 0, -0.6], {3: {sealed: 80, rate: 0.85}, 4: {sealed: 55, rate: 0.72}}]
  ];
  const seen = new Map<Phase, CycleDay>();
  for (const [phase, returns, boards] of scenarios) {
    const d = lastDay(returns, boards, {4: {up: 50}});
    assert.equal(d.phase, phase);
    assert.deepEqual(d.missing, []);
    assert.equal(d.counter, null);
    assert.ok(d.reason.includes(phase), `reason 应写明依据：${d.reason}`);
    assert.ok(d.reason.includes('封板'));
    seen.set(phase, d);
  }
  const surge = seen.get('高潮')!;
  assert.ok(surge.reason.includes('90 家'));
  assert.ok(surge.reason.includes('90%'));
  assert.ok(surge.reason.includes('+1.2%'));
});

test('阈值边界：高潮、冰点、分歧、主升', () => {
  // 高潮边界：恰好 1.0% / 80 家 / 85%
  assert.equal(lastDay([0, 0, 0, 1], {4: {sealed: 80, rate: 0.85}}).phase, '高潮');
  assert.equal(lastDay([0, 0, 0, 1], {4: {sealed: 79, rate: 0.85}}).phase, '主升');
  assert.equal(lastDay([0, 0, 0, 1], {4: {sealed: 80, rate: 0.84}}).phase, '主升');
  assert.equal(lastDay([0, 0, 0, 0.99], {4: {sealed: 80, rate: 0.85}}).phase, '主升');

  // 冰点边界：恰好 -1% / 30 家 / 70%
  assert.equal(lastDay([0, 0, 0, -1], {4: {sealed: 30, rate: 0.7}}).phase, '冰点');
  assert.equal(lastDay([0, 0, 0, -0.99], {4: {sealed: 30, rate: 0.7}}).phase, null);
  assert.equal(lastDay([0, 0, 0, -1], {4: {sealed: 31, rate: 0.7}}).phase, null);
  assert.equal(lastDay([0, 0, 0, -1], {4: {sealed: 30, rate: 0.71}}).phase, null);

  // 分歧边界：指数涨幅 <=0 且封板 50 家 / 封板率 75%
  assert.equal(lastDay([0, 0, 0, 0], {4: {sealed: 50, rate: 0.75}}).phase, '分歧');
  assert.equal(lastDay([0, 0, 0, 0.1], {4: {sealed: 50, rate: 0.75}}).phase, null);

  // 主升边界：0.5% 或近3日 >=1.5%，封板 50 家 / 封板率 75%
  assert.equal(lastDay([0, 0, 0, 0.5], {4: {sealed: 50, rate: 0.75}}).phase, '主升');
  assert.equal(lastDay([0, 0, 0, 0.49], {4: {sealed: 50, rate: 0.75}}).phase, null);
  assert.equal(lastDay([0, 0.8, 0.8, 0.1], {4: {sealed: 50, rate: 0.75}}).phase, '主升');
});

test('阈值边界：退潮、启动、修复', () => {
  // 退潮：指数收跌且封板家数减少 >=15 家或封板率下降 >=10 个百分点
  assert.equal(
    lastDay([0, 0, 0, -0.2], {3: {sealed: 80, rate: 0.85}, 4: {sealed: 65, rate: 0.85}}).phase, '退潮');
  assert.equal(
    lastDay([0, 0, 0, -0.2], {3: {sealed: 80, rate: 0.85}, 4: {sealed: 66, rate: 0.85}}).phase, '分歧');
  assert.equal(
    lastDay([0, 0, 0, -0.2], {3: {sealed: 60, rate: 0.9}, 4: {sealed: 60, rate: 0.8}}).phase, '退潮');
  assert.equal(
    lastDay([0, 0, 0, -0.2], {3: {sealed: 60, rate: 0.89}, 4: {sealed: 60, rate: 0.8}}).phase, '分歧');

  // 启动：指数收涨、封板 40 家 / 封板率 65%，且较前日改善 >=5 家或 >=3 个百分点
  assert.equal(
    lastDay([0, 0, 0, 0.2], {3: {sealed: 35, rate: 0.62}, 4: {sealed: 40, rate: 0.65}}).phase, '启动');
  assert.equal(
    lastDay([0, 0, 0, 0.2], {3: {sealed: 34, rate: 0.62}, 4: {sealed: 39, rate: 0.65}}).phase, null);
  assert.equal(
    lastDay([0, 0, 0, 0.2], {3: {sealed: 40, rate: 0.65}, 4: {sealed: 40, rate: 0.68}}).phase, '启动');
  assert.equal(
    lastDay([0, 0, 0, 0.2], {3: {sealed: 40, rate: 0.65}, 4: {sealed: 40, rate: 0.67}}).phase, null);

  // 修复：近3日 <=-1%，当日处于 -0.5%~0.5%，且封板 40 家 / 封板率 65%
  assert.equal(runCloses([100, 100, 100, 99, 99], {4: {sealed: 45, rate: 0.7}}, {}).phase, '修复');
  assert.equal(runCloses([100, 100, 100, 99.1, 99.1], {4: {sealed: 45, rate: 0.7}}, {}).phase, null);
  assert.equal(
    runCloses([100, 100, 100, 99, 99 * 0.995], {4: {sealed: 45, rate: 0.7}}, {}).phase, '修复');
  assert.equal(
    runCloses([100, 100, 100, 98.5, 98.5 * 1.005], {4: {sealed: 45, rate: 0.7}}, {}).phase, '修复');
  assert.equal(
    runCloses([101, 101, 101, 98.5, 98.5 * 1.0051], {4: {sealed: 45, rate: 0.7}}, {}).phase, null);
});

test('零值作为有效数据保留，不视为缺失', () => {
  const d = lastDay([0, 0, 0, -1.5], {4: {sealed: 0, rate: 0, highest: 0}},
    {4: {up: 0, total: 100}});
  assert.equal(d.phase, '冰点');
  assert.deepEqual(d.missing, []);
  near(d.change, -1.5);
  assert.equal(d.sealed, 0);
  assert.equal(d.sealRate, 0);
  assert.equal(d.highest, 0);
  assert.equal(d.breadth, 0);
  assert.ok(d.reason.includes('封板 0 家'));
  assert.ok(d.reason.includes('封板率 0%'));
});

test('缺值显式留空并阻断阶段，不断言强弱，方向冲突可无广度', () => {
  // 缺少沪深300价格
  const closes = closesFrom([0, 0, 0, 0.6]);
  const dates = closes.map((_, i) => day(i));
  const noIndex = cycleTimeline(
    {dates, prices: {}},
    new Map([[dates[4], makeBoard(dates[4], 60, 0.8, 3)]]),
    new Map([[dates[4], makeMarket(dates[4], 70, 100)]])
  )[4];
  assert.equal(noIndex.phase, null);
  assert.equal(noIndex.change, null);
  assert.equal(noIndex.sealed, 60);
  assert.equal(noIndex.sealRate, 0.8);
  assert.ok(noIndex.missing.includes('沪深300当日涨跌'));
  assert.ok(noIndex.missing.includes('沪深300近3日涨跌'));
  assert.ok(!/(走强|走弱)/.test(noIndex.reason));

  // 缺少当日封板数据
  const {styles, boards, markets} = build([0, 0, 0, 0.6], {}, {4: {up: 70, total: 100}});
  const noBoard = cycleTimeline(styles, boards, markets)[4];
  assert.equal(noBoard.phase, null);
  near(noBoard.change, 0.6);
  assert.equal(noBoard.sealed, null);
  assert.equal(noBoard.sealRate, null);
  assert.equal(noBoard.highest, null);
  assert.ok(noBoard.missing.includes('封板家数'));
  assert.ok(noBoard.missing.includes('封板率'));
  assert.ok(noBoard.missing.includes('最高连板'));
  assert.ok(!noBoard.missing.includes('沪深300当日涨跌'));
  assert.ok(!noBoard.missing.includes('市场广度'));
  assert.ok(!/(走强|走弱)/.test(noBoard.reason));

  // 仅缺封板率
  const noRate = lastDay([0, 0, 0, 0.6], {4: {sealed: 60, rate: null}});
  assert.equal(noRate.phase, null);
  assert.equal(noRate.sealed, 60);
  assert.equal(noRate.sealRate, null);
  assert.ok(noRate.missing.includes('封板率'));
  assert.ok(!noRate.missing.includes('封板家数'));

  // 无广度仍可按指数与涨停结构给候选，但明确缺项
  const noBreadth = lastDay([0, 0, 0, 0.6], {4: {sealed: 60, rate: 0.8}}, {});
  assert.equal(noBreadth.phase, '主升');
  assert.equal(noBreadth.breadth, null);
  assert.deepEqual(noBreadth.missing, ['市场广度']);

  // 仅缺最高连板
  const noHighest = lastDay([0, 0, 0, 0.6],
    {4: {sealed: 60, rate: 0.8, highest: null}}, {4: {up: 70}});
  assert.equal(noHighest.phase, '主升');
  assert.equal(noHighest.highest, null);
  assert.deepEqual(noHighest.missing, ['最高连板']);
});

test('日期错配与广度日历核实', () => {
  const {dates, styles, boards: emptyBoards, markets: validMarkets} = build([0, 0, 0, 0.6]);
  const validBoards = new Map([[dates[4], makeBoard(dates[4], 60, 0.8, 5)]]);

  // 涨停统计日期与交易日不符：整组涨停字段不采用
  const wrongBoard = new Map([[dates[4], makeBoard('2025-12-31', 60, 0.8, 5)]]);
  const b = cycleTimeline(styles, wrongBoard, validMarkets)[4];
  assert.equal(b.phase, null);
  assert.equal(b.sealed, null);
  assert.equal(b.sealRate, null);
  assert.equal(b.highest, null);
  assert.ok(b.missing.includes('封板家数'));
  assert.match(b.reason, /涨停统计日期.*不符/);
  assert.equal(emptyBoards.size, 0);

  // 全市场快照日期不符
  const wrongMarket = new Map([[dates[4], makeMarket('2025-12-31', 70, 100)]]);
  const m1 = cycleTimeline(styles, validBoards, wrongMarket)[4];
  assert.equal(m1.phase, '主升');
  assert.equal(m1.breadth, null);
  assert.deepEqual(m1.missing, ['市场广度']);
  assert.match(m1.reason, /全市场快照日期.*不符/);

  // 交易日历未核实
  const unverified = new Map([[dates[4], makeMarket(dates[4], 70, 100, false)]]);
  const m2 = cycleTimeline(styles, validBoards, unverified)[4];
  assert.equal(m2.phase, '主升');
  assert.equal(m2.breadth, null);
  assert.deepEqual(m2.missing, ['市场广度']);
  assert.match(m2.reason, /交易日历未核实/);

  // 旧数据无核验标记时保持缺失
  const legacy = new Map([[dates[4], makeMarket(dates[4], 70, 100)]]);
  assert.equal(cycleTimeline(styles, validBoards, legacy)[4].breadth, null);
  const verified = new Map([[dates[4], makeMarket(dates[4], 70, 100, true)]]);
  const m3 = cycleTimeline(styles, validBoards, verified)[4];
  assert.equal(m3.breadth, 0.7);
  assert.deepEqual(m3.missing, []);
});

test('广度存 0~1 占比，反例用百分数', () => {
  const d = lastDay([0, 0, 0, 0.6], {4: {sealed: 60, rate: 0.8}}, {4: {up: 70, total: 200}});
  assert.equal(d.breadth, 0.35);
  assert.ok(d.counter?.includes('35%'));
});

test('缺口不前填、不跨缺口比较、不补零', () => {
  // 指数前一日为 null：当日涨跌为 null，不能拿更早价格比较
  const closes = [100, null, 101, 101, 101];
  const built = buildFromCloses(closes, {4: {sealed: 60, rate: 0.8}}, {4: {up: 50, total: 100}});
  const days = cycleTimeline(built.styles, built.boards, built.markets);
  assert.equal(days[1].change, null);
  assert.equal(days[2].change, null);
  near(days[3].change, 0);
  assert.equal(days[3].recent, null); // 近3日窗口含缺口
  assert.equal(days[4].recent, null);
  assert.equal(days[4].phase, '分歧');
  assert.ok(days[4].missing.includes('沪深300近3日涨跌'));

  // 涨停与广度前一日缺失：不拿更早的 i-2 日比较，也不前填当日值
  const gap = build(
    [0, 0, 0, -0.6],
    {2: {sealed: 90, rate: 0.95, highest: 6}, 4: {sealed: 50, rate: 0.7, highest: 1}},
    {2: {up: 80, total: 100}, 4: {up: 30, total: 100}}
  );
  const gapDays = cycleTimeline(gap.styles, gap.boards, gap.markets);
  assert.equal(gapDays[3].sealed, null);
  assert.equal(gapDays[3].breadth, null);
  assert.equal(gapDays[4].sealed, 50);
  assert.equal(gapDays[4].phase, null); // 未与前日比较，不命中退潮
  assert.deepEqual(gapDays[4].risks, []); // 跨缺口既不触发高位退潮也不触发广度恶化
});

test('高位退潮与市场广度恶化风险只在触发时列出', () => {
  const hits: [number, number, boolean][] = [
    [5, 3, true],
    [6, 4, true],
    [5, 2, true],
    [5, 4, false],
    [4, 1, false]
  ];
  for (const [prevHighest, highest, triggered] of hits) {
    const d = lastDay([0, 0, 0, 0], {
      3: {sealed: 60, rate: 0.8, highest: prevHighest},
      4: {sealed: 60, rate: 0.8, highest}
    }, {});
    if (triggered) {
      assert.equal(d.risks.length, 1);
      assert.equal(d.risks[0].id, 'R4');
      assert.ok(d.risks[0].detail.includes(`${prevHighest} 板`));
      assert.ok(d.risks[0].detail.includes(`${highest} 板`));
    } else {
      assert.deepEqual(d.risks, []);
    }
  }

  // 广度下降恰好 15 个百分点触发
  const drop = lastDay([0, 0, 0, 0], {3: {sealed: 60, rate: 0.8}, 4: {sealed: 60, rate: 0.8}},
    {3: {up: 60}, 4: {up: 45}});
  assert.equal(drop.risks.length, 1);
  assert.equal(drop.risks[0].id, 'R5');
  assert.ok(drop.risks[0].detail.includes('60%'));
  assert.ok(drop.risks[0].detail.includes('45%'));
  assert.ok(drop.risks[0].detail.includes('15 个百分点'));

  // 下降 14.9 个百分点不触发
  const safe = lastDay([0, 0, 0, 0], {3: {sealed: 60, rate: 0.8}, 4: {sealed: 60, rate: 0.8}},
    {3: {up: 600, total: 1000}, 4: {up: 451, total: 1000}});
  assert.deepEqual(safe.risks, []);

  // 两类风险可同时触发，顺序固定
  const both = lastDay([0, 0, 0, 0], {
    3: {sealed: 60, rate: 0.8, highest: 6},
    4: {sealed: 60, rate: 0.8, highest: 1}
  }, {3: {up: 70}, 4: {up: 50}});
  assert.equal(both.risks.length, 2);
  assert.deepEqual(both.risks.map(r => r.id), ['R4', 'R5']);

  // 当前快照日历未核实，不采用广度也不触发广度风险
  const unverified = lastDay([0, 0, 0, 0], {3: {sealed: 60, rate: 0.8}, 4: {sealed: 60, rate: 0.8}},
    {3: {up: 80}, 4: {up: 30, calendarVerified: false}});
  assert.equal(unverified.breadth, null);
  assert.deepEqual(unverified.risks, []);
});

test('counter 只写实际冲突，无冲突时为 null', () => {
  // 指数上涨但广度低于 50%
  const upWeak = lastDay([0, 0, 0, 0.6], {4: {sealed: 60, rate: 0.8}}, {4: {up: 40, total: 100}});
  assert.equal(upWeak.phase, '主升');
  assert.ok(upWeak.counter?.includes('方向冲突'));
  assert.ok(upWeak.counter?.includes('+0.6%'));
  assert.ok(upWeak.counter?.includes('40%'));

  // 指数下跌但广度高于 50%
  const downStrong = lastDay([0, 0, 0, -1.5], {4: {sealed: 20, rate: 0.5}},
    {4: {up: 70, total: 100}});
  assert.equal(downStrong.phase, '冰点');
  assert.ok(downStrong.counter?.includes('方向冲突'));
  assert.ok(downStrong.counter?.includes('-1.5%'));
  assert.ok(downStrong.counter?.includes('70%'));

  // 方向与结构一致：counter 为 null
  const aligned = lastDay([0, 0, 0, 0.6],
    {3: {sealed: 55, rate: 0.78}, 4: {sealed: 60, rate: 0.8}}, {4: {up: 70, total: 100}});
  assert.equal(aligned.phase, '主升');
  assert.equal(aligned.counter, null);

  // 指数上涨但封板家数较前日减少
  const structure = lastDay([0, 0, 0, 0.6],
    {3: {sealed: 60, rate: 0.8}, 4: {sealed: 55, rate: 0.8}}, {4: {up: 70, total: 100}});
  assert.equal(structure.phase, '主升');
  assert.ok(structure.counter?.includes('减少 5 家'));

  // 当日上涨与近3日累计方向相反
  const opposite = runCloses([100, 100, 97, 96.5, 96.5 * 1.006], {4: {sealed: 60, rate: 0.8}}, {});
  assert.equal(opposite.phase, '主升');
  assert.ok(opposite.counter?.includes('方向相反'));
});

test('最多输出末 30 个交易日，升序且保留窗口外前一日比较依据', () => {
  const returns = Array.from({length: 39}, (_, i) => i === 38 ? 0.6 : 0.1);
  const {dates, styles, boards, markets} = build(
    returns,
    {39: {sealed: 60, rate: 0.8}},
    {39: {up: 70, total: 100}}
  );
  const days = cycleTimeline(styles, boards, markets);
  assert.equal(dates.length, 40);
  assert.equal(days.length, 30);
  assert.deepEqual(days.map(d => d.date), dates.slice(10));
  assert.ok(days.every((d, i) => i === 0 || days[i - 1].date < d.date));
  near(days[0].change, 0.1); // 使用窗口外前一日收盘价计算
  near(days[days.length - 1].change, 0.6);
  assert.equal(days[days.length - 1].phase, '主升');
});

test('未来数据不改变历史日期结果', () => {
  const baseReturns = [0, -0.2, 0.3, 0.6];
  const boardBase: Record<number, BoardSpec> = {
    3: {sealed: 58, rate: 0.78, highest: 4},
    4: {sealed: 60, rate: 0.8, highest: 4}
  };
  const marketBase: Record<number, MarketSpec> = {
    3: {up: 55, total: 100},
    4: {up: 60, total: 100}
  };
  const before = (() => {
    const b = build(baseReturns, boardBase, marketBase);
    return cycleTimeline(b.styles, b.boards, b.markets);
  })();

  const futureReturns = [2.5, -3.2, 1.1, 0.4];
  const extended = build(
    [...baseReturns, ...futureReturns],
    {
      ...boardBase,
      5: {sealed: 10, rate: 0.3, highest: 8},
      6: {sealed: 95, rate: 0.95, highest: 2},
      7: {sealed: 20, rate: 0.4, highest: 1}
    },
    {
      ...marketBase,
      5: {up: 5, total: 100},
      6: {up: 95, total: 100},
      7: {up: 10, total: 100}
    }
  );
  const after = cycleTimeline(extended.styles, extended.boards, extended.markets);
  for (const oldDay of before) {
    const sameDay = after.find(d => d.date === oldDay.date);
    assert.deepEqual(sameDay, oldDay);
  }
});

test('空日期轴返回空数组', () => {
  assert.deepEqual(cycleTimeline({dates: [], prices: {}}, new Map(), new Map()), []);
});

test('微幅涨跌在展示值与阶段依据中保留方向，真实平盘仍为零', () => {
  const d = lastDay([0,0,0,0.00127244], {3:{sealed:32,rate:.64}, 4:{sealed:62,rate:.7381}});
  assert.equal(d.phase,'启动');
  assert.equal(displayChange(d.change!), '0.0013');
  assert.match(d.reason, /\+0\.0013%/);
  assert.equal(displayChange(-0.00127244), '-0.0013');
  assert.equal(displayChange(0), '0.00');
});
