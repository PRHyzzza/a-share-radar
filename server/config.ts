import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {parseEnv} from 'node:util';
import http from 'node:http';
import https from 'node:https';

export interface ServerConfig {
  port: number;
  fuyaoKey: string;
  marketProxy: string;
}

const projectRoot = resolve(import.meta.dirname, '..');

// Read only the server settings we need. Do not export .env to child processes.
function settings(dir: string) {
  let file: Record<string, string | undefined> = {};
  try {
    file = parseEnv(readFileSync(join(dir, '.env'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return file;
}

export function readModelKey(dir = projectRoot, env = process.env): string {
  return env.DEEPSEEK_API_KEY?.trim() || settings(dir).DEEPSEEK_API_KEY?.trim() || '';
}

export function readConfig(dir: string = projectRoot, env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const file = settings(dir);
  const port = Number(env.PORT || file.PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('PORT 需要是 1 到 65535 之间的整数。');
  const fuyaoKey = env.FUYAO_API_KEY?.trim() || file.FUYAO_API_KEY?.trim() || '';
  const marketProxy = env.MARKET_PROXY?.trim() || file.MARKET_PROXY?.trim() || '';
  return {port, fuyaoKey, marketProxy};
}

// Configure only the local server process. Never pass .env or its key to the proxy.
export function configureProxy(marketProxy: string, env: NodeJS.ProcessEnv = process.env): unknown {
  const inherited = env.https_proxy || env.HTTPS_PROXY || env.http_proxy || env.HTTP_PROXY;
  const direct = marketProxy === 'direct';
  const httpsAgent = https.globalAgent as unknown as {options?: {proxyEnv?: unknown}};
  const setGlobalProxyFromEnv = (http as unknown as {
    setGlobalProxyFromEnv?: (options: {https_proxy: string; no_proxy: string}) => unknown;
  }).setGlobalProxyFromEnv;
  // With Node's startup proxy disabled, direct mode can ignore even a malformed proxy URL.
  if (direct && !httpsAgent.options?.proxyEnv) return;
  const proxy = direct ? inherited : marketProxy || inherited;
  if (!proxy) return;
  if (typeof setGlobalProxyFromEnv !== 'function') {
    if (marketProxy) throw Error('当前 Node.js 不支持 MARKET_PROXY，建议使用 Node.js 26。');
    console.warn('当前 Node.js 不支持自动配置代理，沿用启动时的网络设置。');
    return;
  }
  try {
    const url = new URL(proxy);
    if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash) throw Error();
    const bypass = env.no_proxy || env.NO_PROXY || '';
    return setGlobalProxyFromEnv({
      https_proxy: url.href,
      no_proxy: direct ? '*' : ['localhost', '127.0.0.1', '::1', bypass].filter(Boolean).join(',')
    });
  } catch {
    throw Error('请检查 MARKET_PROXY 或系统代理地址，需使用 http:// 或 https://。');
  }
}
