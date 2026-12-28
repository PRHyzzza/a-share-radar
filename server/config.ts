import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {parseEnv} from 'node:util';
import http from 'node:http';
import https from 'node:https';
import {deepseekBase, openaiBase} from '../src/shared/access.ts';

export interface ServerConfig {
  port: number;
  fuyaoKey: string;
  marketProxy: string;
  deployment?: PublicDeployment;
}

export interface PublicDeployment {
  origin?: string;
  bases: string[];
  // When set, visitor keys travel in an AES-GCM encrypted cookie instead of
  // server memory, so multi-instance hosting (e.g. Vercel) keeps sessions.
  sessionSecret?: string;
}

// Only the operator can extend the destination list. Never use a URL supplied
// by a visitor to make an upstream request.
function deploymentFor(mode: string, origin: string, extra: string, sessionSecret = ''): PublicDeployment | undefined {
  if (mode === 'local' && !origin && !extra) return;
  if (mode !== 'public') throw Error('公网配置需指定 DEPLOY_MODE=public。');
  const valid = (raw: string, base: boolean) => {
    const u = URL.parse(raw);
    if (!u || u.protocol !== 'https:' || u.username || u.password || u.search || u.hash ||
        raw !== u.origin + (base && u.pathname !== '/' ? u.pathname : '') ||
        (base && !/^\/[A-Za-z0-9._~/-]*$/.test(u.pathname)))
      throw Error('请检查 PUBLIC_ORIGIN 或 AI_API_BASES，须使用 HTTPS，不能包含凭据、查询参数或片段。');
    return raw;
  };
  const urls = extra.split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (sessionSecret && sessionSecret.length < 32)
    throw Error('请检查 SESSION_SECRET，至少需要 32 个字符。');
  return {origin: origin ? valid(origin.replace(/\/+$/, ''), false) : undefined,
    bases: [...new Set([deepseekBase, openaiBase, ...urls.map(b => valid(b, true))])],
    ...(sessionSecret ? {sessionSecret} : {})};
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
  if (readConfig(dir, env).deployment) return '';
  return env.DEEPSEEK_API_KEY?.trim() || settings(dir).DEEPSEEK_API_KEY?.trim() || '';
}

export function readCliModel(dir = projectRoot, env = process.env): string {
  if (readConfig(dir, env).deployment) return '';
  const value = env.JIANWEI_CLI_MODEL?.trim() || settings(dir).JIANWEI_CLI_MODEL?.trim() || 'trae-cn/deepseek-v4.1-flash[1m]';
  if (!/^[a-zA-Z0-9][\w.-]*\/[\w.\[\]/:-]{1,120}$/.test(value)) throw Error('请检查 JIANWEI_CLI_MODEL 路由。');
  return value;
}

export function readConfig(dir: string = projectRoot, env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const file = settings(dir);
  const port = Number(env.PORT || file.PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('PORT 需要是 1 到 65535 之间的整数。');
  const option = (name: string) => env[name]?.trim() || file[name]?.trim() || '';
  const deployment = deploymentFor(option('DEPLOY_MODE') || 'local', option('PUBLIC_ORIGIN'), option('AI_API_BASES'), option('SESSION_SECRET'));
  const fuyaoKey = deployment ? '' : option('FUYAO_API_KEY');
  const marketProxy = env.MARKET_PROXY?.trim() || file.MARKET_PROXY?.trim() || '';
  return deployment ? {port, fuyaoKey, marketProxy, deployment} : {port, fuyaoKey, marketProxy};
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
