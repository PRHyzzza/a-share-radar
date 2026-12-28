import {randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import type {BriefIndex, BriefView, CloseSnapshot, Report, CheckResult, Finding} from '../src/shared/brief.ts';
import {spread, side} from '../src/shared/style-math.ts';
import type {StyleData} from '../src/shared/style-data.ts';
import {readCliModel, readModelKey} from './config.ts';
import {closeTime, type Store} from './close-store.ts';
import {buildSnapshot, type ReadSource} from './brief-snapshot.ts';
import {eventSnapshot} from './brief-events.ts';
import {deepseek, messagesFor, parseFindings, promptVersion} from './brief-model.ts';

export class CheckUnavailable extends Error {}
export interface BriefModel {
  models: string[];
  run: (model: string, snapshot: CloseSnapshot) => Promise<Finding[]>;
}

// Run the configured user CLI without project context, tools, persistent sessions or market keys.
export async function claudeBrief(snapshot: CloseSnapshot): Promise<Finding[]> {
  const cli = readCliModel();
  if (!cli) throw Error('公网模式不允许调用本机模型。');
  const {system, user} = messagesFor(snapshot);
  const cwd = await mkdtemp(join(tmpdir(), 'jianwei-'));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
      /^(path|pathext|systemroot|windir|comspec|home|userprofile|localappdata|appdata|temp|tmp|lang|http_proxy|https_proxy|no_proxy|anthropic_\w+|claude_config_dir)$/i.test(k)));
    const raw = await new Promise<string>((resolve, reject) => {
      const child = execFile('claude', ['-p', '--model', cli, '--tools', '', '--strict-mcp-config',
        '--disable-slash-commands', '--setting-sources', 'user', '--no-session-persistence',
        '--system-prompt', system, '--output-format', 'json'], {
        cwd, env, timeout: 90000, maxBuffer: 512000, windowsHide: true, shell: false, encoding: 'utf8'
      }, (error, stdout) => {
        if (!error) resolve(stdout);
        else reject(Error(error.killed ? '模型请求超时，请稍后重试。' : '无法调用 Claude Code，请检查本机登录状态和模型配置。'));
      });
      child.stdin?.on('error', () => {}).end(user);
    });
    try {
      const data = JSON.parse(raw);
      if (data.is_error || typeof data.result !== 'string') throw Error();
      return parseFindings(data.result.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'), snapshot);
    } catch { throw Error('模型输出格式或引用校验失败，未保存此版本。'); }
  } finally { await rm(cwd, {recursive: true, force: true}); }
}

function configuredModel(): BriefModel {
  const key = readModelKey(), cli = readCliModel();
  return {
    models: [...(key ? ['deepseek-flash', 'deepseek-v4-pro'] : []), ...(cli ? [cli] : [])],
    run: (model, snapshot) => model === cli ? claudeBrief(snapshot) : deepseek(key, model, snapshot)
  };
}

export function briefService(files: Store, read: ReadSource, ai = configuredModel(), clock = Date.now) {
  const pending = new Map<string, Promise<BriefView>>();
  function once(key: string, action: () => Promise<BriefView>) {
    const current = pending.get(key);
    if (current) return current;
    const job = action().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  }
  async function list<T>(prefix: string) {
    const keys = (await files.keys()).filter(k => k.startsWith(prefix));
    const result: T[] = [];
    for (const key of keys) {
      const item = await files.read<T>(key);
      if (item) result.push(item);
    }
    return result;
  }
  async function load(id: string): Promise<BriefView> {
    const snapshot = await files.read<CloseSnapshot>('snap-' + id);
    if (snapshot?.id !== id) throw Error('找不到对应的本地快照。');
    const reports = await list<Report>('report-' + id + '-');
    const check = await files.read<CheckResult>('check-' + id);
    return {snapshot, reports: reports.sort((a, b) => b.generated - a.generated), check: check ?? undefined};
  }
  return {
    async index(): Promise<BriefIndex> {
      const history = (await list<CloseSnapshot>('snap-')).map(({id, date, captured, events}) =>
        ({id, date, captured, ...(events && {stock: events.code})}));
      return {models: ai.models, history: history.sort((a, b) => b.date.localeCompare(a.date) || b.captured - a.captured)};
    },
    view: (p: URLSearchParams) => load(p.get('id')!),
    snapshot: () => once('snapshot', async () => {
      const snap = await buildSnapshot(read, clock);
      if (!await files.read('snap-' + snap.id)) await files.save('snap-' + snap.id, snap);
      return load(snap.id);
    }),
    events(p: URLSearchParams) {
      const id = p.get('id')!, code = p.get('code')!;
      return once('events-' + id + '-' + code, async () => {
        const {snapshot} = await load(id);
        const base = snapshot.events ? (await load(snapshot.events.originalId)).snapshot : snapshot;
        const next = await eventSnapshot(base, code, read);
        if (!await files.read('snap-' + next.id)) await files.save('snap-' + next.id, next);
        return load(next.id);
      });
    },
    generate(p: URLSearchParams) {
      const id = p.get('id')!, model = p.get('model')!;
      return once(id + '/' + model, async () => {
        if (!ai.models.includes(model)) throw Error('模型未配置或不受支持。');
        const view = await load(id);
        if (p.get('again') !== '1' && view.reports.some(r => r.model === model && r.prompt === promptVersion))
          return view;
        const findings = await ai.run(model, view.snapshot);
        const report: Report = {id: randomUUID(), date: view.snapshot.date, generated: clock(), snapshotId: id,
          prompt: promptVersion, model, findings};
        await files.save('report-' + id + '-' + report.id, report);
        return load(id);
      });
    },
    check(p: URLSearchParams) {
      const id = p.get('id')!;
      return once('check-' + id, async () => {
        const view = await load(id), {snapshot, check} = view;
        if (check && check.results.every(r => r.met !== null)) return view;
        const data = await read<StyleData>('styles');
        const at = data.dates.indexOf(snapshot.date), next = at + 1, date = data.dates[next];
        if (at < 0) throw new CheckUnavailable('原交易日已超出日线窗口，无法确认下一交易日。');
        if (!date || date <= snapshot.date || closeTime(date) > clock())
          throw new CheckUnavailable('下一交易日尚未收盘或日线未就绪。');
        if (snapshot.captured >= Date.parse(date + 'T09:15:00+08:00'))
          throw new CheckUnavailable('快照保存时下一交易日已进入竞价，跳过事后验证。');
        const results = snapshot.watches.map(({a, b, sign}, i) => {
          if (check?.date === date && check.results[i]?.met != null) return check.results[i];
          const gap = spread(data, a, b, next, 5);
          return {gap, met: gap === null ? null : side(gap) === sign};
        });
        await files.save('check-' + id, {snapshotId: id, date, checked: clock(), results});
        return load(id);
      });
    }
  };
}
