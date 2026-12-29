import {createHash} from 'node:crypto';
import {stockCode, type CloseSnapshot, type Evidence} from '../src/shared/brief.ts';
import {validDate} from '../src/shared/rotation.ts';
import {eventRows, type EventKind, type EventRow} from './event-rows.ts';
import {closeTime} from './close-store.ts';
import {fuyaoData, shDate, type GetJson} from './providers.ts';
import type {ReadSource} from './brief-snapshot.ts';

const labels = {dragon:'龙虎榜', monitor:'重点监控', anomaly:'异动', notice:'公告', news:'新闻'};
const stamp = (n: number) => new Date(n + 28800000).toISOString().slice(0, 19).replace('T', ' ');

interface EventBatch {
  captured: number;
  cutoff: number;
  coverage: string[];
  rows: (EventRow & {observed: number})[];
}

// Date-only records can be frozen as observed today, never reconstructed from a later query.
export async function loadEvents(key: string, code: string, date: string, captured: number,
  get?: GetJson, clock = Date.now): Promise<EventBatch> {
  if (!key) throw Error('请先配置同花顺密钥。');
  const started = clock();
  if (!stockCode.test(code) || !validDate(date) || !Number.isSafeInteger(captured) ||
      captured < closeTime(date) || captured > started) throw Error('个股代码或收盘快照时点无效。');
  const today = shDate(started) === date;
  const historicalCutoff = Math.min(captured, Date.parse(date + 'T23:59:59.999+08:00'));
  const signal = AbortSignal.timeout(45000);
  const rows: EventBatch['rows'] = [], coverage: string[] = [];
  let stopped = '', lastObserved = started;
  async function source(kind: EventKind, path: string, params: Record<string, string>) {
    const label = labels[kind];
    if (stopped) { coverage.push(label + ' · 已暂停'); return; }
    try {
      const data = await fuyaoData(key, path, params, label, signal, get);
      const observed = clock();
      if (observed < lastObserved || shDate(observed) !== shDate(started)) {
        stopped = '时钟变化';
        return;
      }
      lastObserved = observed;
      const items = eventRows(kind, data, code, date, today ? observed : historicalCutoff, observed);
      const kept = items.slice(0, kind === 'news' ? 5 : 3);
      const partial = items.length > kept.length || (kind === 'news' && data.has_more) ||
        (kind === 'anomaly' && data.was_truncated) || (kind === 'monitor' && data.pagination?.has_next) ||
        (kind === 'notice' && data.items.length && data.items.at(-1)?.date >= date);
      coverage.push(label + ' · ' + (kept.length ? kept.length + ' 条' : '未匹配') + (partial ? '（部分）' : ''));
      rows.push(...kept.map(row => ({...row, observed})));
    } catch (err) {
      const status = (err as {fuyaoCode?: number}).fuyaoCode;
      if (status === 2001) stopped = '密钥无效';
      if (status === 4001) stopped = '额度或频率受限';
      if (signal.aborted) stopped = '请求超时';
      coverage.push(label + ' · ' + (stopped || (status === 2003 ? '无权限' : status === 3002 ? '未就绪' : '查询失败')));
    }
  }
  await source('anomaly','news/anomaly/analysis',{thscode:code,begin_date:date,end_date:date});
  if (today) {
    await source('dragon','a-share/special-data/dragon-tiger-list',{board_type:'all',date});
    await source('monitor','a-share/special-data/abnormal-monitor-list',{state:'current',page:'1',size:'30'});
    await source('notice','news/notice/list',{thscode:code,ctime:'0',limit:'100'});
  } else coverage.push('龙虎榜、重点监控与公告缺少精确发布时间，历史补查已跳过');
  await source('news','news/stock/timeline-list',{thscode:code,offset:'first',size:'100'});
  const end = clock();
  if (stopped === '时钟变化' || shDate(end) !== shDate(started) || end < lastObserved)
    throw Error('查询期间日期或时钟变化，请重试。');
  if (!rows.length) throw Error('没有可核实的同日事件，未另存。' + coverage.join('，'));
  return {captured:end, cutoff:today ? end : historicalCutoff, coverage, rows};
}

export async function eventSnapshot(base: CloseSnapshot, code: string, read: ReadSource): Promise<CloseSnapshot> {
  if (!stockCode.test(code) || base.events) throw Error('请选择原始快照和有效个股。');
  const {rows, coverage, captured, cutoff} = await read<EventBatch>('close/events',
    {code, date:base.date, captured:String(base.captured)});
  const events = {originalId:base.id, originalCaptured:base.captured, code, cutoff, coverage};
  const stock = [base.themes?.stocks[code]?.name, code].filter(Boolean).join(' ');
  const extra = rows.map((row, i): Evidence => {
    const when = row.published === null ? '发布时间未提供 · 采集 ' + stamp(row.observed) :
      (row.kind === 'anomaly' ? '首次解读 ' : '发布 ') + stamp(row.published) +
      (row.latest && row.latest > row.published ? ' · 最晚记录 ' + stamp(row.latest) : '') +
      ((row.latest ?? row.published) > closeTime(base.date) ? '（盘后）' : '');
    return {id:'E' + (i+1), area:'events', label:row.kind === 'monitor' ? stock : stock + ' · ' + labels[row.kind],
      value:(row.hypothesis ? '假设 · ' : '') + row.title, detail:row.detail,
      source:row.source + ' · ' + when, ...(row.url && {url:row.url})};
  });
  const id = createHash('sha256').update(JSON.stringify({events, extra})).digest('hex').slice(0,32);
  return {...base, id, captured, events, evidence:[...base.evidence,...extra]};
}
