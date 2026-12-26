'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync, writeFileSync, unlinkSync, rmdirSync} = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const http = require('node:http');
const {readConfig, configureProxy} = require('../config');

test('Server config supports optional .env, quoted keys and environment overrides', t => {
  const dir = mkdtempSync(join(tmpdir(), 'radar-config-'));
  const file = join(dir, '.env');
  t.after(() => {
    unlinkSync(file);
    rmdirSync(dir);
  });
  const empty = readConfig(dir, {});
  writeFileSync(file, 'FUYAO_API_KEY="local-test" # comment\r\nPORT=4318\r\nUNUSED=omit\r\n');
  assert.deepEqual(empty, {port:4317, fuyaoKey:'', marketProxy:''});
  assert.deepEqual(readConfig(dir, {}), {port:4318, fuyaoKey:'local-test', marketProxy:''});
  assert.deepEqual(readConfig(dir, {PORT:'4319', FUYAO_API_KEY:' override '}),
    {port:4319, fuyaoKey:'override', marketProxy:''});
  assert.throws(() => readConfig(dir, {PORT:'99999'}), /PORT/);
  writeFileSync(file, 'MARKET_PROXY=direct\n');
  assert.equal(readConfig(dir, {HTTPS_PROXY:'http://localhost:1234'}).marketProxy,'direct');
  assert.equal(readConfig(dir, {MARKET_PROXY:'http://localhost:4321'}).marketProxy,'http://localhost:4321');
});

const nativeProxy = typeof http.setGlobalProxyFromEnv==='function';
test('Proxy selection preserves exclusions and redacts malformed URLs', {skip:!nativeProxy}, t => {
  const setup = t.mock.method(http, 'setGlobalProxyFromEnv', options=>options);
  const env = {HTTPS_PROXY:'http://localhost:1234',NO_PROXY:'example.org'};
  configureProxy('', {});
  assert.equal(setup.mock.callCount(),0);
  const direct = configureProxy('direct',env);
  assert.ok(!direct || direct.no_proxy==='*');
  const custom = configureProxy('http://localhost:2345',env);
  assert.equal(custom.https_proxy,'http://localhost:2345/');
  assert.match(custom.no_proxy,/127\.0\.0\.1.*example\.org/);
  assert.throws(()=>configureProxy('socks5://user:test-secret@localhost:1234',{}),
    e=>e.message.includes('MARKET_PROXY') && !e.message.includes('test-secret'));
});

test('HTTPS requests use local CONNECT without exposing the API key to the proxy', {skip:!nativeProxy}, async t => {
  const proxy = http.createServer();
  let tunnel;
  proxy.on('connect',(req,socket)=>{
    tunnel=req;
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  t.after(()=>proxy.close());
  const restore = configureProxy('',{HTTPS_PROXY:'http://127.0.0.1:'+proxy.address().port});
  t.after(restore);
  await assert.rejects(fetch('https://127.0.0.2:7777/probe',{
    headers:{'X-api-key':'test-only'}, signal:AbortSignal.timeout(2000)
  }));
  assert.equal(tunnel?.url,'127.0.0.2:7777');
  assert.equal(tunnel.headers['x-api-key'],undefined);
});
