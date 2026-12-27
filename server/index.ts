import http from 'node:http';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {daily, tencent, shDate, windowAt} from './providers.ts';
import {sentiment, history, sharedTape} from './market-feed.ts';
import {industryDetail} from './industry.ts';
import {loadLimitPool} from './limit-pools.ts';
import {loadLadder} from './ladder.ts';
import {loadFeedback} from './feedback.ts';
import {radar, conceptCatalog} from './radar.ts';
import {loadMetrics} from './radar-metrics.ts';
import {loadStyles} from './styles.ts';
import type {LimitPoolPayload} from '../src/shared/limit-pools.ts';
import type {LadderPayload} from '../src/shared/ladder.ts';
import {validDate} from '../src/shared/rotation.ts';
import {readConfig, configureProxy} from './config.ts';

export type Loader = (params: URLSearchParams) => unknown | Promise<unknown>;
export type Loaders = Map<string, Loader>;
export interface ServerOptions {
  /** Directory containing the built frontend (Vite `dist/`). */
  dist?: string;
}

const types: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.json': 'application/json'
};

const {port, fuyaoKey, marketProxy} = readConfig();
function defaultSources(caches: Cache): Loaders {
  const tape = sharedTape(fuyaoKey);
  const pool = (date: string, kind: string) => refresh('sentiment/pools', new URLSearchParams({date, kind}),
    caches, sources) as Promise<LimitPoolPayload>;
  const sources: Loaders = new Map<string, Loader>([
    ['radar', () => radar(fuyaoKey, pool)],
    ['styles', () => loadStyles(fuyaoKey)],
    ['radar/concepts', () => conceptCatalog(fuyaoKey)],
    ['radar/metrics', p => loadMetrics(fuyaoKey, p.get('codes')!.split(','), p.get('date')!)],
    ['fuyao', () => daily(fuyaoKey, false)], ['tencent', () => tencent()],
    ['industry', () => daily(fuyaoKey, true)],
    ['industry/detail', p => industryDetail(fuyaoKey, p.get('code')!, tape)],
    ['sentiment', () => sentiment(fuyaoKey, undefined, tape)],
    ['sentiment/history', () => history(fuyaoKey)],
    ['sentiment/ladder', () => loadLadder(fuyaoKey)],
    ['sentiment/feedback', p => loadFeedback(fuyaoKey, p.get('date')!, {
      tape,
      pool,
      ladder: () => refresh('sentiment/ladder', new URLSearchParams(), caches, sources) as Promise<LadderPayload>
    })],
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
    const partial = source === 'sentiment/history' && (data as {warnings?: string[]})?.warnings?.length;
    current.until = partial ? 0 : Date.now() + ttl;
    return data;
  }).catch(error => { caches.delete(key); throw error; });
  caches.set(key, current);
  return current.result;
}

export function createServer(loaders?: Loaders, options: ServerOptions = {}) {
  const caches: Cache = new Map();
  const sources = loaders ?? defaultSources(caches);
  const distRoot = path.resolve(options.dist ?? path.join(import.meta.dirname, '..', 'dist'));
  return http.createServer(async (req, res) => {
    const send = (status: number, body: string | Buffer, type = 'text/plain') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
      });
      res.end(body);
    };
    const host = req.headers.host;
    if (!['localhost', '127.0.0.1'].some(ip => host === ip + ':' + req.socket.localPort)) return send(403, 'Forbidden');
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
    if (req.method === 'POST' && name.startsWith('api/') && sources.has(name.slice(4))) {
      if (req.headers.origin !== 'http://' + host || req.headers['x-market-action'] !== 'sync')
        return send(403, 'Forbidden');
      try {
        const source = name.slice(4);
        const params = new URLSearchParams((req.url ?? '').split('?')[1]);
        if (source === 'radar/metrics') {
          const codes = (params.get('codes') ?? '').split(',');
          if (params.size !== 2 || !validDate(params.get('date') ?? '') || codes.length > 9 ||
              new Set(codes).size !== codes.length || codes.some(code => !/^ti\d{6}$/.test(code)))
            return send(400, JSON.stringify({error: '板块代码或交易日无效。'}), 'application/json');
          params.set('codes', codes.sort().join(','));
        } else if (source === 'industry/detail') {
          if (params.size !== 1 || !/^ti\d{6}$/.test(params.get('code') ?? ''))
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
        const data = await refresh(source, params, caches, sources);
        send(200, JSON.stringify(data), 'application/json');
      } catch (error) {
        // Only expose our Chinese error messages. Never relay request headers or raw API responses.
        const message = (error as Error).message;
        const msg = /^[一-鿿]/.test(message) ? message : '行情服务暂时不可用，请检查网络。';
        send(502, JSON.stringify({error: msg}), 'application/json');
      }
      return;
    }
    send(404, 'Not found');
  });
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
  server = createServer();
  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(err.code === 'EADDRINUSE' ? '端口已被占用，请设置其他 PORT。' : err.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    const url = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : port) + '/';
    console.log('见微 · A 股行业轮动  ' + url + '   (Ctrl+C 停止)');
    if (process.argv.includes('--open') && process.platform === 'win32')
      import('node:child_process').then(({spawn}) =>
        spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {windowsHide: true, stdio: 'ignore'}).unref());
  });
}
