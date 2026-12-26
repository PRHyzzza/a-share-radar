'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const {fuyao,tencent} = require('./providers');
const {sentiment,history} = require('./market-feed');
const files = new Set(['index.html','style.css','rotation.js','demo.js','app.js','chart.js','mark.svg',
  'sentiment.html','sentiment.css','sentiment-view.js']);
const types = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml'};
const {readConfig, configureProxy} = require('./config');
const {port, fuyaoKey, marketProxy} = readConfig();
const sources = new Map([
  ['fuyao',()=>fuyao(fuyaoKey)], ['tencent',()=>tencent()],
  ['sentiment',()=>sentiment(fuyaoKey)], ['sentiment/history',()=>history(fuyaoKey)]
]);
let proxyError;

function refresh(source,caches,loaders) {
  if(proxyError) throw proxyError;
  const entry = caches.get(source);
  if(entry && entry.until>Date.now()) return entry.result;
  const current={until:Infinity};
  const ttl=source==='sentiment'?60000:300000;
  current.result=Promise.resolve().then(loaders.get(source)).then(data=>{
    current.until=Date.now()+ttl;
    return data;
  }).catch(error=>{caches.delete(source); throw error;});
  caches.set(source,current);
  return current.result;
}
function createServer(loaders=sources) {
  const caches=new Map();
  return http.createServer(async(req,res)=>{
    const send = (status,body,type='text/plain')=>{
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});
      res.end(body);
    };
    const host = req.headers.host;
    if(!['localhost','127.0.0.1'].some(ip=>host===ip+':'+req.socket.localPort)) return send(403,'Forbidden');
    const name = req.url==='/' ? 'index.html' : req.url.slice(1).split('?')[0];
    if(req.method==='GET' && files.has(name)) {
      try { send(200, await fs.readFile(path.join(__dirname,name)),types[path.extname(name)]); }
      catch { send(404,'Not found'); }
      return;
    }
    if(req.method==='POST' && name.startsWith('api/') && loaders.has(name.slice(4))) {
      if(req.headers.origin!=='http://'+host || req.headers['x-market-action']!=='sync')
        return send(403,'Forbidden');
      try {
        const data = await refresh(name.slice(4),caches,loaders);
        send(200,JSON.stringify(data),'application/json');
      } catch(error) {
        // Only expose our Chinese error messages. Never relay request headers or raw API responses.
        const msg = /^[\u4e00-\u9fff]/.test(error.message) ? error.message : '行情服务暂时不可用，请检查网络。';
        send(502,JSON.stringify({error:msg}),'application/json');
      }
      return;
    }
    send(404,'Not found');
  });
}
if(require.main===module) {
  try { configureProxy(marketProxy); }
  catch (error) { proxyError = error; console.error(error.message); }
  const server = createServer();
  server.on('error',err=>{console.error(err.code==='EADDRINUSE' ? '端口已被占用，请设置其他 PORT。' : err.message);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>{
    const url = 'http://127.0.0.1:'+server.address().port+'/';
    console.log('见微 · A 股行业轮动  '+url+'   (Ctrl+C 停止)');
    if(process.argv.includes('--open') && process.platform==='win32')
      require('node:child_process').spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true,stdio:'ignore'}).unref();
  });
}
module.exports={createServer};
