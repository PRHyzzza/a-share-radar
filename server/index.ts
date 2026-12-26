import http from 'node:http';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {fuyao, tencent} from './providers.ts';
import {sentiment, history} from './market-feed.ts';
import {readConfig, configureProxy} from './config.ts';

export type Loader = () => unknown | Promise<unknown>;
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
const sources: Loaders = new Map<string, Loader>([
  ['fuyao', () => fuyao(fuyaoKey)], ['tencent', () => tencent()],
  ['sentiment', () => sentiment(fuyaoKey)], ['sentiment/history', () => history(fuyaoKey)]
]);
let proxyError: Error | undefined;

function refresh(source: string, caches: Map<string, {until: number; result: Promise<unknown>}>, loaders: Loaders) {
  if (proxyError) throw proxyError;
  const entry = caches.get(source);
  if (entry && entry.until > Date.now()) return entry.result;
  const current = {until: Infinity, result: Promise.resolve() as Promise<unknown>};
  const ttl = source === 'sentiment' ? 60000 : 300000;
  current.result = Promise.resolve().then(() => loaders.get(source)!()).then(data => {
    current.until = Date.now() + ttl;
    return data;
  }).catch(error => { caches.delete(source); throw error; });
  caches.set(source, current);
  return current.result;
}

export function createServer(loaders: Loaders = sources, options: ServerOptions = {}) {
  const caches = new Map<string, {until: number; result: Promise<unknown>}>();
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
    if (req.method === 'POST' && name.startsWith('api/') && loaders.has(name.slice(4))) {
      if (req.headers.origin !== 'http://' + host || req.headers['x-market-action'] !== 'sync')
        return send(403, 'Forbidden');
      try {
        const data = await refresh(name.slice(4), caches, loaders);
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
