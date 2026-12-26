'use strict';
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {parseEnv} = require('node:util');
const http = require('node:http');
const https = require('node:https');

// Read only the server settings we need. Do not export .env to child processes.
function readConfig(dir = __dirname, env = process.env) {
  let file = {};
  try {
    file = parseEnv(readFileSync(join(dir, '.env'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const port = Number(env.PORT || file.PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('PORT 需要是 1 到 65535 之间的整数。');
  const fuyaoKey = env.FUYAO_API_KEY?.trim() || file.FUYAO_API_KEY?.trim() || '';
  const marketProxy = env.MARKET_PROXY?.trim() || file.MARKET_PROXY?.trim() || '';
  return {port, fuyaoKey, marketProxy};
}

// Configure only the local server process. Never pass .env or its key to the proxy.
function configureProxy(marketProxy, env = process.env) {
  const inherited = env.https_proxy || env.HTTPS_PROXY || env.http_proxy || env.HTTP_PROXY;
  const direct = marketProxy === 'direct';
  // With Node's startup proxy disabled, direct mode can ignore even a malformed proxy URL.
  if (direct && !https.globalAgent.options.proxyEnv) return;
  const proxy = direct ? inherited : marketProxy || inherited;
  if (!proxy) return;
  if (typeof http.setGlobalProxyFromEnv !== 'function') {
    if (marketProxy) throw Error('当前 Node.js 不支持 MARKET_PROXY，建议使用 Node.js 26。');
    console.warn('当前 Node.js 不支持自动配置代理，沿用启动时的网络设置。');
    return;
  }
  try {
    const url = new URL(proxy);
    if (!['http:', 'https:'].includes(url.protocol) || url.pathname!=='/' || url.search || url.hash) throw Error();
    const bypass = env.no_proxy || env.NO_PROXY || '';
    return http.setGlobalProxyFromEnv({
      https_proxy: url.href,
      no_proxy: direct ? '*' : ['localhost','127.0.0.1','::1',bypass].filter(Boolean).join(',')
    });
  } catch {
    throw Error('请检查 MARKET_PROXY 或系统代理地址，需使用 http:// 或 https://。');
  }
}

module.exports = {readConfig, configureProxy};
