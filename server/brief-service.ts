import {randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import type {BriefIndex, BriefView, CloseSnapshot, Report, CheckResult, Finding} from '../src/shared/brief.ts';
import type {StyleData} from '../src/shared/style-data.ts';
import type {MarketData} from '../src/shared/types.ts';
import type {Verification} from '../src/shared/verification.ts';
import {rotationStudy, type RotationStudy} from '../src/shared/rotation-study.ts';
import {sectors} from '../src/shared/rotation.ts';
import {readCliModel, readModelKey} from './config.ts';
import type {Store} from './close-store.ts';
import {shDate, windowAt} from './providers.ts';
import {CheckUnavailable, nextCheck, originals, samplesFor} from './brief-verification.ts';
import {buildSnapshot, type ReadSource} from './brief-snapshot.ts';
import {eventSnapshot} from './brief-events.ts';
import {deepseek, messagesFor, parseFindings, promptVersion} from './brief-model.ts';

export {CheckUnavailable};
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
  const pending = new Map<string, Promise<unknown>>();
  function once<T>(key: string, action: () => Promise<T>) {
    const current = pending.get(key);
    if (current) return current as Promise<T>;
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
  // A manual check and a batch may overlap. Re-read inside the same per-snapshot job
  // so a partial response can never overwrite a result that has already been frozen.
  function verifyOne(snap: CloseSnapshot, prices: () => Promise<StyleData>) {
    const key = 'check-' + snap.id;
    return once(key, async () => {
      const previous = await files.read<CheckResult>(key);
      if (previous && previous.results.every(r => r.met !== null)) return previous;
      const result = nextCheck(snap, previous, await prices(), clock());
      await files.save(key, result);
      return result;
    });
  }
  async function history(update = false): Promise<Verification> {
    const now = clock();
    const snaps = originals(await list<CloseSnapshot>('snap-'), now);
    const reports = new Map<string, Report[]>();
    for (const r of await list<Report>('report-')) {
      const group = reports.get(r.snapshotId) ?? [];
      group.push(r);
      reports.set(r.snapshotId, group);
    }
    const samples: Verification['samples'] = [];
    let styles: Promise<StyleData> | undefined;
    const prices = () => styles ??= read<StyleData>('styles');
    for (const snap of snaps) {
      let check: CheckResult | null;
      try {
        check = update ? await verifyOne(snap, prices) : await files.read<CheckResult>('check-' + snap.id);
      } catch (error) {
        if (!(error instanceof CheckUnavailable)) throw error;
        check = await files.read<CheckResult>('check-' + snap.id);
      }
      samples.push(...samplesFor(snap, reports.get(snap.id) ?? [], check, clock()));
    }
    const study = await files.read<RotationStudy>('rotation-study');
    return {samples, study:study && study.end <= shDate(windowAt(now).end) ? study : null};
  }
  function capture(target?: string) {
    return once('snapshot', async () => {
      const snap = await buildSnapshot(read, clock, target);
      if (!await files.read('snap-' + snap.id)) await files.save('snap-' + snap.id, snap);
      return load(snap.id);
    });
  }
  return {
    scheduledSnapshot: (date: string) => capture(date),
    history: () => history(),
    verify: () => once('verify', () => history(true)),
    study: () => once('study', async () => {
      const data = await read<MarketData>('fuyao');
      const study = rotationStudy(data, sectors, shDate(windowAt(clock()).end));
      await files.save('rotation-study', study);
      return study;
    }),
    async index(): Promise<BriefIndex> {
      const history = (await list<CloseSnapshot>('snap-')).map(({id, date, captured, events}) =>
        ({id, date, captured, ...(events && {stock: events.code})}));
      return {models: ai.models, history: history.sort((a, b) => b.date.localeCompare(a.date) || b.captured - a.captured)};
    },
    view: (p: URLSearchParams) => load(p.get('id')!),
    snapshot: () => capture(),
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
    async check(p: URLSearchParams) {
      const id = p.get('id')!;
      const view = await load(id);
      const check = await verifyOne(view.snapshot, () => read<StyleData>('styles'));
      return {...view, check};
    }
  };
}
