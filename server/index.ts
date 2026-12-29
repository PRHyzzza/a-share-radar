import http from 'node:http';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {daily, fuyaoData, tencent, shDate, windowAt} from './providers.ts';
import {boards} from '../src/shared/sentiment-stats.ts';
import {sentiment, history, sharedTape, monitorSession} from './market-feed.ts';
import {industryDetail} from './industry.ts';
import {loadLimitPool} from './limit-pools.ts';
import {loadLadder} from './ladder.ts';
import {loadFeedback, auctions} from './feedback.ts';
import {monitor} from './monitor.ts';
import {liveStyles} from './monitor-sample.ts';
import {radar, conceptCatalog} from './radar.ts';
import {loadMetrics} from './radar-metrics.ts';
import {loadStyles, styleCalendar} from './styles.ts';
import {autoClose} from './auto-close.ts';
import type {LimitPoolPayload} from '../src/shared/limit-pools.ts';
import type {LadderPayload} from '../src/shared/ladder.ts';
import {validDate} from '../src/shared/rotation.ts';
import {stockCode} from '../src/shared/brief.ts';
import {loadEvents} from './brief-events.ts';
import {archive, closedMembers, localFiles, type Store} from './close-store.ts';
import type {IndustryDetail} from '../src/shared/industry.ts';
import type {BoardStats} from '../src/shared/types.ts';
import {briefService, CheckUnavailable, type BriefModel} from './brief-service.ts';
import type {SectorRef} from '../src/shared/radar.ts';
import {readConfig, configureProxy, type PublicDeployment} from './config.ts';
import {AccessError, publicAccess, publicModel, type Visitor} from './public-access.ts';

export type Loader = (params: URLSearchParams) => unknown | Promise<unknown>;
export type Loaders = Map<string, Loader>;
export interface ServerOptions {
  /** Directory containing the built frontend (Vite `dist/`). */
  dist?: string;
  storeDir?: string;
  model?: BriefModel;
  deployment?: PublicDeployment;
  /** Only the standalone local entry point should run persisted background jobs. */
  autoClose?: boolean;
}

const types: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.json': 'application/json'
};

const {port, fuyaoKey: localKey, marketProxy, deployment} = readConfig();
function defaultSources(caches: Cache, saved: ReturnType<typeof archive>, fuyaoKey: string): Loaders {
  const tape = sharedTape(fuyaoKey);
  const historyCache = new Map<string,BoardStats>();
  const pool = (date: string, kind: string) => refresh('sentiment/pools', new URLSearchParams({date, kind}),
    caches, sources) as Promise<LimitPoolPayload>;
  const sources: Loaders = new Map<string, Loader>([
    ['radar', () => radar(fuyaoKey, pool).then(data => saved.radar(data))],
    ['close/calendar', () => styleCalendar(fuyaoKey)],
    ['close/monitor-session', () => monitorSession(fuyaoKey)],
    ['close/auction-now', p => auctions(fuyaoKey,p.get('codes')!.split(','),p.get('date')!)],
    ['close/style-now', () => liveStyles(fuyaoKey)],
    ['close/events', p => loadEvents(fuyaoKey, p.get('code')!, p.get('date')!, Number(p.get('captured')))],
    ['close/themes', p => {
      const codes = p.get('codes')!.split(',');
      if (codes.length > 6 || codes.some(c => !/^ti\d{6}$/.test(c))) throw Error('题材指数代码无效。');
      return daily(fuyaoKey, Object.fromEntries(codes.map(c => [c, c])));
    }],
    ['close/board', async p => {
      const date = p.get('date')!;
      const row = boards(await fuyaoData(fuyaoKey, 'a-share/special-data/limit-up-statistics',
        {date}, '历史涨停统计', AbortSignal.timeout(15000)));
      return saved.board(date, row);
    }],
    ['styles', () => loadStyles(fuyaoKey)],
    ['radar/concepts', () => conceptCatalog(fuyaoKey)],
    ['radar/rotation', async p => {
      const catalog = await refresh('radar/concepts', new URLSearchParams(), caches, sources) as SectorRef[];
      const codes = p.get('codes')!.split(',');
      const selected = catalog.filter(s => s.kind === 'cn_concept' && codes.includes(s.code));
      if (selected.length !== codes.length) throw Error('有自选概念已不在目录中，请重新选择。');
      return daily(fuyaoKey, Object.fromEntries(selected.map(s => [s.code, s.name])));
    }],
    ['radar/metrics', p => loadMetrics(fuyaoKey, p.get('codes')!.split(','), p.get('date')!)],
    ['fuyao', () => daily(fuyaoKey, false)], ['tencent', () => tencent()],
    ['industry', () => daily(fuyaoKey, true)],
    ['industry/detail', p => industryDetail(fuyaoKey, p.get('code')!, tape).then(data => saved.members(p.get('code')!, data))],
    ['sentiment', async () => {
      const data = await saved.breadth(await sentiment(fuyaoKey, undefined, tape));
      if (data.board?.date === data.market?.date && data.market && data.market.timestamp >= Date.parse(data.market.date + 'T15:00:00+08:00')) {
        for (const key of caches.keys()) if (key.startsWith('sentiment/history:')) caches.delete(key);
      }
      return data;
    }],
    ['sentiment/history', () => history(fuyaoKey, undefined, Date.now(), historyCache).then(data => saved.history(data))],
    ['sentiment/ladder', () => loadLadder(fuyaoKey)],
    ['sentiment/feedback', p => loadFeedback(fuyaoKey, p.get('date')!, {
      tape,
      pool,
      ladder: () => refresh('sentiment/ladder', new URLSearchParams(), caches, sources) as Promise<LadderPayload>
    }).then(data => saved.auction(data))],
    ['sentiment/pools', p => loadLimitPool(fuyaoKey, p.get('date')!, p.get('kind')! as 'up' | 'break' | 'down')]
  ]);
  return sources;
}
let proxyError: Error | undefined;

type Cache = Map<string, {until: number; result: Promise<unknown>}>;

function refresh(source: string, params: URLSearchParams, caches: Cache, loaders: Loaders) {
  if (proxyError) throw proxyError;
  const now = Date.now();
  const session = shDate(windowAt(now).end);
  const key = source + ':' + session + ':' + params.toString();
  const entry = caches.get(key);
  if (entry && entry.until > Date.now()) return entry.result;
  for (const [k, v] of caches) if (v.until <= now) caches.delete(k);
  const current = {until: Infinity, result: Promise.resolve() as Promise<unknown>};
  const ttl = ['radar', 'sentiment', 'sentiment/pools', 'sentiment/feedback', 'sentiment/ladder', 'industry/detail']
    .includes(source) ? 60000 : 300000;
  current.result = Promise.resolve().then(() => loaders.get(source)!(params)).then(data => {
    const partial = ['close/events','close/monitor-session','close/auction-now','close/style-now'].includes(source)
      || (source === 'sentiment/history' && (data as {warnings?: string[]})?.warnings?.length);
    current.until = partial ? 0 : Date.now() + ttl;
    return data;
  }).catch(error => { caches.delete(key); throw error; });
  caches.set(key, current);
  return current.result;
}

function services(files: Store, marketKey: string, model?: BriefModel, loaders?: Loaders, allowSchedule = false) {
  const caches: Cache = new Map();
  const sources = loaders ? new Map(loaders) : defaultSources(caches, archive(files), marketKey);
  const read = <T>(name: string, params?: Record<string, string>) => {
    if (name === 'saved/members') return files.read('members-' + params!.date + '-' + params!.code) as Promise<T>;
    if (name.startsWith('saved/')) return files.read(name.slice(6) + '-' + params!.date) as Promise<T>;
    return refresh(name, new URLSearchParams(params), caches, sources) as Promise<T>;
  };
  const {scheduledSnapshot, ...brief} = briefService(files, read, model);
  for (const [name, loader] of Object.entries(brief)) sources.set('brief/' + name, loader);
  const auto = allowSchedule && sources.has('close/calendar') ? autoClose(files, {
    available:!!loaders || !!marketKey, index:brief.index, capture:scheduledSnapshot,
    calendar:()=>refresh('close/calendar', new URLSearchParams(), caches, sources) as Promise<string[]>
  }) : undefined;
  const watch = allowSchedule && sources.has('close/monitor-session') ? monitor(files,read,!!loaders || !!marketKey) : undefined;
  if (auto || watch) sources.set('brief/index', async () => ({
    ...await brief.index(),autoClose:await auto?.status(),monitor:await watch?.status()
  }));
  if (auto) sources.set('brief/auto', p => auto.change(p.get('enabled') === '1'));
  if (watch) sources.set('brief/monitor', p => p.has('mode')
    ? watch.change(p.get('mode') === 'auction' ? 'auction' : 'intraday',p.get('enabled') === '1')
    : watch.status(p.get('date') ?? undefined));
  sources.set('industry/archive', async p => {
    const date = p.get('date')!, code = p.get('code')!;
    const saved = await files.read<IndustryDetail>('members-' + date + '-' + code);
    return closedMembers(saved, date, code, Date.now()) ? saved : null;
  });
  return {caches,sources,auto,watch};
}

export function createServer(loaders?: Loaders, options: ServerOptions = {}) {
  const mode = options.deployment ?? deployment;
  const access = mode ? publicAccess(mode, options.storeDir) : null;
  const local = access ? null : services(localFiles(options.storeDir), localKey, options.model, loaders, options.autoClose);
  const sessions = new WeakMap<NonNullable<Visitor['session']>,ReturnType<typeof services>>();
  const free = {sources:new Map<string,Loader>([['tencent',()=>tencent()]]),caches:new Map() as Cache,auto:undefined,watch:undefined};
  function forVisitor({session,files}:Visitor, source:string) {
    if (source === 'tencent') return free;
    if (source === 'brief/generate') {
      if (!session?.aiKey) throw new AccessError('请先在「密钥设置」填写自己的 AI 密钥。',403);
    } else if (!['brief/index','brief/view','brief/history','industry/archive'].includes(source) && !session?.marketKey)
      throw new AccessError('请先在「密钥设置」填写自己的同花顺密钥。',403);
    if (!files) throw new AccessError('请先配置自己的密钥以使用个人存档。',403);
    const existing = session && sessions.get(session);
    if (existing) return existing;
    const instance = services(files, session?.marketKey ?? '', publicModel(session), loaders);
    if (session) sessions.set(session, instance);
    return instance;
  }
  const distRoot = path.resolve(options.dist ?? path.join(import.meta.dirname, '..', 'dist'));
  const server = http.createServer(async (req, res) => {
    const send = (status: number, body: string | Buffer, type = 'text/plain') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
      });
      res.end(body);
    };
    const host = req.headers.host;
    const origin = mode?.origin ?? 'http://' + host;
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (mode?.origin ? host !== new URL(mode.origin).host || (forwardedProto !== undefined && forwardedProto !== 'https') :
        !['localhost','127.0.0.1'].some(ip=>host === ip + ':' + req.socket.localPort) ||
        Object.keys(req.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-'))) return send(403, 'Forbidden');
    const name = req.url === '/' ? 'index.html' : (req.url ?? '').slice(1).split('?')[0];
    if (req.method === 'GET' && !name.startsWith('api/')) {
      // Only ever serve built frontend files from dist/, never project sources or .env.
      let decoded: string;
      try { decoded = decodeURIComponent(name); } catch { return send(400, 'Bad request'); }
      if (decoded.includes('\0') || decoded.includes('\\')) return send(404, 'Not found');
      const resolved = path.resolve(distRoot, './' + decoded);
      const inside = resolved === distRoot || resolved.startsWith(distRoot + path.sep);
      const type = types[path.extname(resolved).toLowerCase()];
      if (inside && type) {
        try { send(200, await fs.readFile(resolved), type); }
        catch { send(404, 'Not found'); }
        return;
      }
      return send(404, 'Not found');
    }
    if (req.method === 'POST' && name.startsWith('api/') && !name.startsWith('api/close/')) {
      if (req.headers.origin !== origin || req.headers['x-market-action'] !== 'sync')
        return send(403, 'Forbidden');
      try {
        const source = name.slice(4);
        const params = new URLSearchParams((req.url ?? '').split('?')[1]);
        const json = (value:unknown) => send(200,JSON.stringify(value),'application/json');
        let ctx = local;
        if (access) {
          const visitor = await access.identify(req);
          if (source === 'access' && !params.size) return json(access.describe(visitor));
          if ((req.headers['x-jianwei-scope'] ?? '') !== visitor.scope)
            throw new AccessError('个人存档已切换，请刷新当前页面。',409);
          if (source === 'access/save' || source === 'access/exit') {
            if (params.size) throw new AccessError('设置不接受网址参数。');
            return json(await access.change(req,res,visitor,source==='access/exit'));
          }
          if (source==='brief/index' && !visitor.files && !params.size) return json({models:[], history:[]});
          if (source === 'brief/generate' && visitor.session?.aiKey &&
              !publicModel(visitor.session).models.includes(params.get('model') ?? ''))
            throw new AccessError('只能使用当前密钥设置中的模型。',403);
          ctx = forVisitor(visitor,source);
        } else if (source === 'access' && !params.size) return json({mode:'local'});
        if (!ctx?.sources.has(source)) return send(404, 'Not found');
        const {sources,caches} = ctx;
        if (source === 'brief/monitor') {
          const view = params.size === 1 && validDate(params.get('date') ?? '');
          const toggle = params.size === 2 && /^(auction|intraday)$/.test(params.get('mode') ?? '') &&
            /^[01]$/.test(params.get('enabled') ?? '');
          if (params.size && !view && !toggle)
            return send(400,JSON.stringify({error:'监控设置无效。'}),'application/json');
        } else if (source === 'brief/auto') {
          if (params.size !== 1 || !/^[01]$/.test(params.get('enabled') ?? ''))
            return send(400,JSON.stringify({error:'自动归档设置无效。'}),'application/json');
        } else if (source === 'brief/events') {
          if (params.size !== 2 || !/^[a-f0-9]{32}$/.test(params.get('id') ?? '') || !stockCode.test(params.get('code') ?? ''))
            return send(400, JSON.stringify({error: '快照编号或个股代码无效。'}), 'application/json');
        } else if (source === 'brief/view' || source === 'brief/generate' || source === 'brief/check') {
          const generate = source === 'brief/generate';
          if (params.size !== (generate ? 3 : 1) || !/^[a-f0-9]{32}$/.test(params.get('id') ?? '') ||
              (generate && (!/^[01]$/.test(params.get('again') ?? '') || !params.get('model'))))
            return send(400, JSON.stringify({error: '研判参数无效。'}), 'application/json');
        } else if (source === 'radar/metrics' || source === 'radar/rotation') {
          const codes = (params.get('codes') ?? '').split(',');
          if ((source === 'radar/metrics' ? params.size !== 2 || !validDate(params.get('date') ?? '') : params.size !== 1)
              || codes.length > 9 ||
              new Set(codes).size !== codes.length || codes.some(code => !/^ti\d{6}$/.test(code)))
            return send(400, JSON.stringify({error: '板块代码或交易日无效。'}), 'application/json');
          params.set('codes', codes.sort().join(','));
        } else if (source === 'industry/detail' || source === 'industry/archive') {
          if ((source === 'industry/detail' ? params.size !== 1 : params.size !== 2 || !validDate(params.get('date') ?? '')) || !/^ti\d{6}$/.test(params.get('code') ?? ''))
            return send(400, JSON.stringify({error: '行业代码无效。'}), 'application/json');
        } else if (source === 'sentiment/feedback') {
          if (params.size !== 1 || !validDate(params.get('date') ?? ''))
            return send(400, JSON.stringify({error: '反馈交易日无效。'}), 'application/json');
        } else if (source === 'sentiment/pools') {
          if (params.size !== 2 || !validDate(params.get('date') ?? '') ||
              !['up', 'down', 'break'].includes(params.get('kind') ?? ''))
            return send(400, JSON.stringify({error: '交易日或股票池无效。'}), 'application/json');
        } else if (params.size) return send(400, JSON.stringify({error: '请求参数无效。'}), 'application/json');
        params.sort();
        const data = source.startsWith('brief/') || source === 'industry/archive'
          ? await sources.get(source)!(params) : await refresh(source, params, caches, sources);
        json(data);
      } catch (error) {
        if (error instanceof AccessError) return send(error.status,JSON.stringify({error:error.message}),'application/json');
        // Only expose our Chinese error messages. Never relay request headers or raw API responses.
        const message = (error as Error).message;
        const msg = /^(?:[一-鿿]|AI )/.test(message) ? message : '本地服务暂时不可用，请检查网络或存档权限。';
        send(error instanceof CheckUnavailable ? 409 : 502, JSON.stringify({error: msg}), 'application/json');
      }
      return;
    }
    send(404, 'Not found');
  });
  if (access) server.once('close',access.close);
  if (local?.auto) {
    server.once('listening',local.auto.start);
    server.once('close',local.auto.stop);
  }
  if (local?.watch) {
    server.once('listening',local.watch.start);
    server.once('close',local.watch.stop);
  }
  return server;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const distIndex = path.join(import.meta.dirname, '..', 'dist', 'index.html');
  if (!existsSync(distIndex)) {
    console.error('未找到前端构建产物 dist/index.html，请先运行 pnpm build 或直接使用 pnpm start。');
    process.exit(1);
  }
  let server;
  try {
    configureProxy(marketProxy);
  } catch (error) {
    proxyError = error as Error;
    console.error(proxyError.message);
  }
  server = createServer(undefined,{autoClose:true});
  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(err.code === 'EADDRINUSE' ? '端口已被占用，请设置其他 PORT。' : err.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    const url = deployment?.origin ?? 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : port) + '/';
    console.log('见微 · ' + (deployment ? '公网自带密钥' : '本地模式') + '  ' + url + '   (Ctrl+C 停止)');
    if (process.argv.includes('--open') && process.platform === 'win32')
      import('node:child_process').then(({spawn}) =>
        spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {windowsHide: true, stdio: 'ignore'}).unref());
  });
}
