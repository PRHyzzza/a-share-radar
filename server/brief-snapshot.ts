import {createHash} from 'node:crypto';
import type {CloseSnapshot, Evidence, Watch} from '../src/shared/brief.ts';
import {stylePairs, styleNames, type StyleData} from '../src/shared/style-data.ts';
import {gain, runLength, spread, side} from '../src/shared/style-math.ts';
import type {BoardStats, MarketData, SentimentPayload, Snapshot} from '../src/shared/types.ts';
import {aggregateFeedback, type FeedbackPayload} from '../src/shared/feedback.ts';
import type {RadarPayload} from '../src/shared/radar.ts';
import {temperatureScore} from '../src/shared/sentiment-stats.ts';
import {cycleRiskNames, displayChange} from '../src/shared/brief-cycle.ts';
import {baseCode, snapshot, validDate} from '../src/shared/rotation.ts';
import {closedRadar, closeTime, readyTime} from './close-store.ts';
import {reviewThemes, themeEvidence} from './brief-themes.ts';
import {broadConcept} from '../src/shared/theme-clusters.ts';
import {closedBoard, closedMarket, loadCycle} from './brief-history.ts';
import {shDate, windowAt} from './providers.ts';

export type ReadSource = <T>(source: string, params?: Record<string, string>) => Promise<T>;
const fixed = (n: number | null, unit: string) => n == null ? '缺数据' : n.toFixed(2) + unit;
const rate = (n: number | null) => fixed(n === null ? null : 100 * n, '%');
const time = (n: number) => new Date(n + 28800000).toISOString().slice(0, 19).replace('T', ' ');
const rules = 'close-v3';

export async function buildSnapshot(read: ReadSource, clock = Date.now, target?: string): Promise<CloseSnapshot> {
  // Only the trading calendar in loadStyles defines the target day. Never roll back to a more complete day.
  const started = clock();
  const session = shDate(windowAt(started).end);
  const styles = await read<StyleData>('styles');
  const t = styles.dates.length - 1, date = styles.dates[t];
  if (!date || !validDate(date) || date > session || (target && (date !== target || date !== shDate(clock()))))
    throw Error('最近交易日尚未收盘或日期无效。');
  const evidence: Evidence[] = [], watches: Watch[] = [], warnings: string[] = [];
  const styleGaps: NonNullable<CloseSnapshot['styleGaps']> = [];
  function add(id: string, area: Evidence['area'], label: string, value: string, detail: string, source: string, triggered?: boolean) {
    evidence.push({id, area, label, value, detail, source, triggered});
  }
  let stopped = false;
  async function optional<T>(name: string, params?: Record<string, string>) {
    if (stopped && !name.startsWith('saved/')) return null;
    try { return await read<T>(name, params); }
    catch (e) {
      if (!stopped && [2001, 4001].includes((e as {fuyaoCode?: number}).fuyaoCode ?? 0)) {
        stopped = true;
        warnings.push('行情授权或额度受限，已停止后续同步。');
      }
      return null;
    }
  }
  const closed = (ms: number) => Number.isSafeInteger(ms) && ms >= closeTime(date) && ms <= clock();
  for (const [i, pair] of stylePairs.entries()) {
    const {a, b, left, right, name} = pair;
    const gaps = [5, 20].map(n => spread(styles, a, b, t, n));
    styleGaps.push({short: gaps[0], medium: gaps[1]});
    const dir = side(gaps[0]), mid = side(gaps[1]), id = 'S' + (i + 1);
    if (gaps.includes(null)) warnings.push(name + '部分窗口缺价，未补值。');
    if (gaps.every(g => g === null)) continue;
    const leader = dir === null ? '缺价' : dir === 0 ? '持平' : (dir > 0 ? left : right) + '占优';
    const leadGain = dir ? gain(styles, dir > 0 ? a : b, t, 5) : null;
    const basis = leadGain == null ? '' : leadGain > 0 ? '（上涨领先）' : leadGain < 0 ? '（跌幅较小）' : '（持平领先）';
    const sample = (code: string) => {
      const value = gain(styles, code, t, 5);
      return styleNames[code] + ' ' + (value == null ? '缺数据' : displayChange(value) + '%');
    };
    add(id, 'style', name, '近 5 日' + leader + basis, '5 日涨幅 · ' + sample(a) + ' / ' + sample(b) +
      ' · 前者减后者 · 5 日 ' + fixed(gaps[0], ' 个百分点') + ' · 20 日 ' + fixed(gaps[1], ' 个百分点') +
      (dir ? ' · 5 日窗口连续占优 ' + runLength(styles, a, b, t, 5) + ' 日' : ''), '风格指数日线');
    if (dir) watches.push({a, b, sign: dir, evidence: id, label: name + ' · ' + leader});
    if (dir && mid && mid !== dir)
      add('D' + i, 'risk', name, '短中期分歧', '近 5 日' + leader + '，近 20 日' + (mid > 0 ? left : right) +
        '占优。短期领先尚未得到中期确认。', '风格指数日线 · ' + id);
  }
  if (!evidence.length || (target && styleGaps.every(g=>g.short === null)))
    throw Error('最近收盘日风格日线缺失，请稍后重试。');

  const today = date === shDate(clock());
  const mood = today ? await optional<SentimentPayload>('sentiment') :
    await optional<SentimentPayload>('saved/breadth', {date});
  const cached = !today && !mood?.board ? await optional<BoardStats>('saved/board', {date}) : null;
  const b = mood?.board ?? closedBoard(cached, date, clock()) ?? await optional<BoardStats>('close/board', {date});
  const m = mood?.market;
  if (clock === Date.now) await readyTime([b?.timestamp, m?.timestamp]);
  const board = closedBoard(b, date, clock());
  const market = closedMarket(m, date, clock());
  if (board) {
    add('M1', 'market', '涨停结构', board.sealed + ' 家封板', '炸板 ' + board.opened + ' 家 · 封板率 ' +
      rate(board.sealRate) + ' · 二板档晋级率 ' + rate(board.levels[1]?.rate ?? null) +
      ' · 最高连板 ' + (board.highest ?? '未知'), '涨停统计 · 交易日 ' + date + ' · 就绪 ' + time(board.timestamp));
  } else warnings.push('当日收盘涨停统计缺失或时点不符。');
  if (market) {
    const score = temperatureScore(board, market), coverage = market.turnoverCoverage;
    add('M2', 'market', '市场广度', '上涨 ' + market.up + ' / ' + market.total + ' 家',
      '温度 ' + (score ?? '缺数据') + ' · 成交额 ' + fixed(market.turnover === null ? null : market.turnover / 1e8, ' 亿元')
      + (coverage ? ' · 金额覆盖 ' + coverage.valid + '/' + coverage.total : ''), '全 A 快照 · ' + time(market.timestamp));
    if (market.turnover == null) warnings.push('部分成交额缺失，未计算总额。');
    const feedback = await optional<FeedbackPayload>(today ? 'sentiment/feedback' : 'saved/feedback', {date});
    if (feedback?.date === date && feedback.previous === styles.dates[t - 1] && closed(feedback.timestamp)) {
      const {sealedAvg, sealedDown} = aggregateFeedback(feedback);
      if (sealedAvg.valid) add('M3', 'market', '昨涨停今日表现', '平均 ' + fixed(sealedAvg.value, '%'),
        '有效 ' + sealedAvg.valid + '/' + sealedAvg.total + ' · 跌停 ' + (sealedDown.value ?? '未知') +
        '（有效 ' + sealedDown.valid + '）', '昨日反馈 · ' + time(feedback.timestamp));
    }
    if (!evidence.some(e => e.id === 'M3')) warnings.push('昨日涨停反馈缺失或交易日不匹配。');
  } else warnings.push(today ? '收盘广度或交易日未核实，暂停温度和昨日反馈。' : '本机无可用收盘广度存档，暂停温度和昨日反馈。');

  const rawRadar = today ? await optional<RadarPayload>('radar') : await optional<RadarPayload>('saved/radar', {date});
  const radar = closedRadar(rawRadar, date, clock()) ? rawRadar : null;
  if (radar) {
    if (board && (board.sealed !== radar.up.length || board.opened !== radar.broken.length))
      warnings.push('统计与个股池家数不同，主线按个股池计算。');
    if (radar.unmatched.cn_concept || radar.unmatched.industry) warnings.push('部分股票缺少板块归属。');
    const groups = radar.rows.filter(r => r.up.length && (r.kind === 'industry' || !broadConcept(r.name)))
      .sort((a, b) => b.up.length - a.up.length || a.code.localeCompare(b.code));
    const stocks = new Map(radar.up.map(s => [s.thscode, s]));
    for (const kind of ['industry', 'cn_concept'] as const) {
      groups.filter(r => r.kind === kind).slice(0, 2).forEach((r, i) => {
        const leaders = r.up.map(code => stocks.get(code)).filter(s => s !== undefined)
          .sort((a,b) => b.continue_day_cnt - a.continue_day_cnt || a.thscode.localeCompare(b.thscode))
          .slice(0, 2).map(s => s.name + ' ' + s.continue_day_cnt + ' 板');
        add((kind === 'industry' ? 'I' : 'C') + (i + 1), 'themes', r.name, '涨停 ' + r.up.length + ' 家',
          '按本次归属较前日 ' + (r.delta == null ? '未知' : r.delta + ' 家') + ' · 炸板 ' + r.broken.length + ' 家 · 池内封板率 ' + rate(r.sealRate)
          + (leaders.length ? ' · 按板数举例 ' + leaders.join('、') : ''),
          (kind === 'industry' ? '行业' : '概念') + '个股池 · ' + time(Math.max(...radar.ready!)));
      });
    }
    if (groups.length) add('R1', 'risk', '板块归属', '热度可能重叠',
      '原始行业和概念各取前两名，概念剔除宽泛标签。题材只在组内去重，不可跨组累加。阶段按同一核心概念逐日比较。', '主线雷达');
    else warnings.push('没有可用的主线候选。');
  } else warnings.push(today ? '主线数据缺失或非当日收盘数据。' : '本机无当日主线存档，不套用当前板块归属。');

  let rotation: Snapshot | undefined;
  const data = await optional<MarketData>('industry');
  if (data?.calendarVerified && data.expectedDate === date && data.dates.at(-1) === date && data.dates.length >= 41) {
    const snap = snapshot(data, baseCode, data.dates.length - 1, 5);
    rotation = snap;
    const leading = snap.rows.filter(r => r.q === 0).sort((a, b) => b.y - a.y);
    const incoming = leading.filter(r => r.prev.q !== 0), lost = snap.rows.filter(r => r.prev.q === 0 && r.q !== 0);
    const names = (rows: typeof leading) => rows.slice(0, 3).map(r => r.name).join('、');
    if (snap.rows.length) add('L1', 'rotation', '领先象限', leading.length + ' / ' + snap.rows.length + ' 个行业',
      '对比 5 日前 · 新进 ' + incoming.length + ' ' + names(incoming) + ' · 退出 ' + lost.length + ' ' + names(lost), '行业指数日线 · 沪深300');
    if (snap.missing.length) warnings.push('行业轮动剔除缺价样本 ' + snap.missing.length + ' 个。');
    const first = leading[0];
    if (first) add('L2', 'rotation', first.name, '5 日超额 ' + fixed(first.y, ' 个百分点'),
      '领先组内超额最高 · 近 5 日成交额环比 ' + fixed(first.amountChange, '%') + ' · ' + (first.volumeSignal ?? '无可用量价信号'), '行业指数日线 · 沪深300');
    const valid = snap.rows.filter(r => {
      const price = data.prices[r.code].at(-2);
      return r.amountRatio != null && price != null && Number.isFinite(price) && price > 0;
    });
    const divergence = valid.filter(r => r.volumeSignal === '量价背离');
    const example = (row: typeof divergence[number]) => {
      const prices = data.prices[row.code];
      const direction = prices.at(-1)! > prices.at(-2)! ? '缩量上涨' : '放量下跌';
      return row.name + '（' + direction + '，额比 ' + row.amountRatio!.toFixed(2) + '）';
    };
    if (valid.length) add('R2', 'risk', '量价背离', divergence.length + ' / ' + valid.length + ' 个行业',
      divergence.length ? '按样本举例 · ' + divergence.slice(0, 3).map(example).join('、') : '样本内未出现放量下跌或缩量上涨',
      '行业指数日线 · 此前 20 日均额', divergence.length > 0);
    if (valid.length < snap.rows.length) warnings.push('量价背离检查排除缺价或额比不可用的行业 ' + (snap.rows.length - valid.length) + ' 个。');
  }
  if (!evidence.some(e => e.area === 'rotation')) warnings.push('行业日线未就绪或交易日未核实。');
  const themes = radar ? await reviewThemes(radar, styles.dates, rotation, optional, clock, warnings) : undefined;
  if (themes) evidence.push(...themeEvidence(themes));
  const cycle = await loadCycle(styles, board, market, read, stopped, warnings, clock);
  const current = cycle.at(-1)!;
  if (board) add('M4', 'market', '周期候选', current.phase ?? '暂无法判断',
    [current.reason, current.counter && '反例 · ' + current.counter,
      current.missing.length ? '缺少' + current.missing.join('、') : ''].filter(Boolean).join(' · '),
    '沪深300 日线与收盘统计 · ' + date);
  for (const {id, detail} of current.risks) {
    add(id, 'risk', cycleRiskNames[id], '已触发', detail,
      (id === 'R4' ? '最高连板' : '全 A 上涨占比') + ' · ' + styles.dates[t - 1] + ' 至 ' + date, true);
  }
  if (warnings.length) add('R3', 'risk', '数据完整性', warnings.length + ' 项提示', '缺失或口径冲突会限制判断，详见快照提示。', '本地校验');
  const captured = clock();
  if (captured < started || shDate(windowAt(captured).end) !== session || (today && shDate(captured) !== date))
    throw Error('同步期间收盘窗口已切换，请重新同步。');
  const body = {date, rules, evidence, warnings, watches, cycle, styleGaps, themes};
  // The API can change its ready timestamp on every read of identical historical observations.
  const identity = {...body, evidence: evidence.map(e => ({...e,
    source: e.source.replace(/ · (?:就绪 )?\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, '')}))};
  const id = createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 32);
  return {...body, id, captured};
}
