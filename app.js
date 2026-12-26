'use strict';
const R = Rotation, C = Charts, $ = id => document.getElementById(id);
const icons = {
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.6M3 12h.6M3 19h.6"/>',
  help:'<circle cx="12" cy="12" r="9.4"/><path d="M9.3 9a2.8 2.8 0 1 1 4.1 2.5c-.95.5-1.4 1-1.4 2M12 17h.01"/>',
  info:'<circle cx="12" cy="12" r="9.3"/><path d="M12 10.7v5.7M12 7.2h.01"/>',
  down:'<path d="m6 9 6 6 6-6"/>', left:'<path d="m15 6-6 6 6 6"/>', right:'<path d="m9 6 6 6-6 6"/>',
  calendar:'<rect x="3.3" y="5" width="17.4" height="16" rx="2.6"/><path d="M7.6 3v4M16.4 3v4M4 10h16"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4"/>',
  expand:'<path d="M3.5 9V4H9m6 0h5.5v5m0 6v5H15m-6 0H3.5v-5"/>',
  shrink:'<path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5"/>',
  search:'<circle cx="10.7" cy="10.7" r="7.3"/><path d="m16 16 5 5"/>',
  activity:'<path d="M2 12h4l4-9 4 18 4-9h4"/>',
  arrow:'<path d="M3 12h17m-6-6 6 6-6 6"/>',close:'<path d="M5.5 5.5l13 13m0-13-13 13"/>',
  cloud:'<path d="M7 18H6a4.5 4.5 0 0 1-.9-8.9A7 7 0 0 1 18.7 8 5.2 5.2 0 0 1 18 18h-1M12 12v9m-3-3 3 3 3-3"/>',
  file:'<path d="M14 2H5v20h14V7l-5-5v5h5M8 12h8m-8 4h5"/>',
  check:'<path d="m4 12 5 5 11-11"/>'
};
const icon = key=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[key]}</svg>`;
document.querySelectorAll('[data-icon]').forEach(e=>e.outerHTML=icon(e.dataset.icon));
const palette = q=>`--accent:${C.colors[q].dot};--strong:${C.colors[q].strong};--wash:${C.colors[q].wash}`;
const chip = q=>`<span class="chip" style="${palette(q)}">${R.groups[q]}</span>`;
const signed = (n,d=2)=> (n>=0?'+':'')+n.toFixed(d);
const pct = (n,d=2)=>signed(n,d)+'%';
const money = n=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const codeText = c=>c.slice(2)+'.'+c.slice(0,2).toUpperCase();
const cls = n => n>=0?'up':'down';
const previousLabel = {5:'一周前',10:'两周前',20:'一月前'};
const sources={demo:'示例数据',csv:'本地 CSV',fuyao:'同花顺日线',tencent:'腾讯日线'};
const cacheKey = 'jianwei.local.daily.1';
let data, t, snap, source, span=5, base=R.baseCode, trace=true;
let table=false, filter=null, movedOnly=false, sort='x', descending=true, focusCode=null;
let toastTimer, syncPending=false;
function notify(msg) {
  clearTimeout(toastTimer);
  $('toast').textContent=msg;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3400);
}
function modal(title,body) {
  hideTip();
  $('modalTitle').textContent=title;
  $('content').innerHTML=body;
  if(!$('modal').open) $('modal').showModal();
  $('modal').scrollTop=0;
}
$('dismiss').onclick=()=>$('modal').close();
$('modal').onclick=e=>{
  if(e.target!==$('modal')) return;
  const box=$('modal').getBoundingClientRect();
  if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom) $('modal').close();
};
function setData(next, key) {
  data=next; source=key; t=data.dates.length-1;
  if(!data.prices[base]) base=R.baseCode;
  filter=null; movedOnly=false; $('query').value='';
  $('feedName').textContent=sources[source];
  document.querySelector('.status').classList.toggle('live',source!=='demo');
  $('benchmark').innerHTML=Object.keys(R.indices).filter(k=>data.prices[k])
    .map(code=>`<option value="${code}">${R.indices[code]}</option>`).join('');
  $('date').innerHTML=data.dates.map((day,i)=>i>=R.historySize?`<option value="${i}">${day}</option>`:'').reverse().join('');
  render();
}
function render() {
  hideTip();
  snap=R.snapshot(data,base,t,span);
  $('baseName').textContent=R.indices[base];
  $('benchmark').value=base;
  $('date').value=t;
  $('dateText').textContent=snap.date;
  $('previous').disabled=t<=R.historySize;
  $('next').disabled=t===data.dates.length-1;
  $('total').textContent=snap.rows.length+' 个行业 ETF';
  $('title').textContent=table?'行业明细':'行业轮动象限图';
  $('export').innerHTML=icon('download')+'<span>'+(table?'导出 CSV':'导出图片')+'</span>';
  $('export').setAttribute('aria-label',table?'导出 CSV':'导出图片');
  $('navChart').classList.toggle('active',!table);
  $('navRows').classList.toggle('active',table);
  $('dashboard').classList.toggle('rows',table);
  $('tableView').hidden=!table;
  document.querySelector('.search').hidden=!table;
  $('chart').hidden=$('tracking').hidden=document.querySelector('.chart-tools').hidden=table;
  document.querySelectorAll('[data-span]').forEach(btn=>{
    btn.classList.toggle('active',Number(btn.dataset.span)===span);
    btn.setAttribute('aria-pressed',Number(btn.dataset.span)===span);
  });
  $('summary').innerHTML=R.groups.map((name,q)=>`<button style="${palette(q)}" class="${q===filter?'active':''}" aria-pressed="${q===filter}" title="筛选${name}行业，再次点击清除" data-q="${q}"><span class="dot"></span><b>${name}</b><strong>${snap.current[q]}</strong><small>${previousLabel[span]} ${snap.past[q]}</small></button>`).join('');
  $('export').disabled=false;
  if(table) renderTable();
  else { renderPlot(); renderMovers(); }
  renderMarket();
  $('note').textContent=source==='demo'?'示例数据 · 点位据参考图近似复原，历史轨迹与指数曲线为模拟':
    sources[source]+' · 数据截至 '+snap.date+' · 按共同交易日计算';
}
function renderPlot() {
  if(table||!snap) return;
  const {clientWidth:w,clientHeight:h}=$('chart');
  if(w && h) $('chart').innerHTML=C.plot(snap,w,h,{trace,filter});
}
function renderMovers() {
  const list=snap.movers.slice(0,6);
  $('trackCaption').textContent=R.periods[span]+'跨象限行业 · 按位移排序';
  $('movers').innerHTML=list.map((r,i)=>`<button class="mover" data-code="${r.code}" aria-label="${r.name}，${R.groups[r.prev.q]}转为${R.groups[r.q]}"><span class="rank">0${i+1}</span><span class="name">${r.name}<small>${r.code.slice(2)}</small></span><span class="shift">${chip(r.prev.q)}${icon('arrow')}${chip(r.q)}</span></button>`).join('')||'<p class="empty">本期没有行业跨越象限</p>';
  $('showAll').innerHTML=snap.movers.length?'查看全部 '+snap.movers.length+' 个变动行业'+icon('right'):'查看行业明细'+icon('right');
}
const indexCodes=Object.keys(R.indices).slice(1);
function renderMarket() {
  $('tiles').innerHTML=indexCodes.map((code,i)=>{
    const stats=R.indexStats(data.prices[code],t);
    const title=`<span class="index-name">${R.indices[code]}</span>`;
    if(!stats) return `<button disabled class="card tile"><span>${title}未导入</span></button>`;
    return `<button class="card tile" data-base="${code}" title="使用${R.names[code]}作为比较基准">
      <span>${title}<strong>${money(stats.close)}</strong><span class="change ${cls(stats.change)}">${pct(stats.change)}</span></span>
      <span class="chartlet">${C.spark(stats,'spark'+i)}<small>${stats.bias===null?'不足 60 日':'偏离 <b class="'+cls(stats.bias)+'">'+pct(stats.bias,1)+'</b>'}</small></span></button>`;
  }).join('');
}
function highlight(code) {
  if(code===focusCode) return;
  focusCode=code;
  for(const el of document.querySelectorAll('#chart [data-code],.mover')) {
    const match=code===el.dataset.code;
    el.classList.toggle('lit',match);
    el.classList.toggle('faded',Boolean(code&&!match&&!el.classList.contains('mover')));
    if(code && match) el.style.opacity=1;
    else el.style.removeProperty('opacity');
  }
}
function hideTip() { $('tip').hidden=true; highlight(null); }
function showTip(code,x,y) {
  const r=snap.rows.find(r=>r.code===code);
  const tip=$('tip');
  highlight(code);
  tip.innerHTML=`<div class="item-head"><strong>${r.name} · ${r.code.slice(2)}</strong>${chip(r.q)}</div>
    <p>相对强度偏离<b>${pct(r.x)}</b></p><p>相对动量<b>${signed(r.y)} 个百分点</b></p>
    <p>${previousLabel[span]}<b>${R.groups[r.prev.q]}象限</b></p>`;
  tip.hidden=false;
  tip.style.left=Math.max(6, x+tip.offsetWidth+22>innerWidth?x-tip.offsetWidth-14:x+16)+'px';
  tip.style.top=Math.max(6,Math.min(innerHeight-tip.offsetHeight-8,y-tip.offsetHeight/2))+'px';
}
$('chart').onpointermove=e=>{
  if(e.pointerType==='touch') return;
  const node=e.target.closest('.sector');
  if(node) showTip(node.dataset.code,e.clientX,e.clientY);
  else hideTip();
};
$('chart').onpointerleave=hideTip;
$('movers').onpointerover=e=>highlight(e.target.closest('[data-code]')?.dataset.code||null);
$('movers').onpointerleave=hideTip;
$('chart').onfocusin=e=>{
  const node=e.target.closest('.sector');
  if(!node) return;
  const {x,y}=node.getBoundingClientRect();
  showTip(node.dataset.code,x+14,y+14);
};
$('chart').onfocusout=hideTip;
$('chart').onkeydown=e=>{
  if(e.key==='Enter'||e.key===' ') {e.preventDefault(); detail(e.target.dataset.code);}
};
function switchView(rows,changes=false) {
  table=rows; movedOnly=changes; filter=null;
  $('query').value='';
  sort=changes?'distance':'x'; descending=true;
  render();
  window.scrollTo({top:0,behavior:'instant'});
}
const fields=[['name','行业 / ETF'],['q','当前象限'],['prev','对比象限'],['x','相对强度 (%)'],['y','动量 (百分点)'],['distance','位移']];
function visibleRows() {
  const query=$('query').value.trim().toLowerCase();
  const value=r=>sort==='prev'?r.prev.q:r[sort];
  return snap.rows.filter(r=>(!movedOnly||r.moved)&&(filter===null||filter===r.q)&&
    (r.name.includes(query)||r.code.includes(query)||codeText(r.code).toLowerCase().includes(query)))
    .sort((a,b)=>(descending?-1:1)*(sort==='name'?a.name.localeCompare(b.name,'zh'):value(a)-value(b)));
}
function renderTable() {
  const rows=visibleRows();
  $('all').classList.toggle('active',!movedOnly);
  $('changes').classList.toggle('active',movedOnly);
  $('found').textContent='共 '+rows.length+' 个行业';
  $('columns').innerHTML='<tr>'+fields.map(([key,label])=>`<th><button data-sort="${key}">${key==='prev'?previousLabel[span]:label} ${sort===key?(descending?'↓':'↑'):'↕'}</button></th>`).join('')+'</tr>';
  $('body').innerHTML=rows.map(r=>`<tr data-code="${r.code}"><td><button class="rowname">${r.name}<small>${codeText(r.code)}</small></button></td>
    <td>${chip(r.q)}</td><td>${chip(r.prev.q)}</td><td class="${cls(r.x)}">${signed(r.x)}</td><td class="${cls(r.y)}">${signed(r.y)}</td><td>${r.distance.toFixed(2)}</td></tr>`).join('')||
    '<tr><td colspan="6"><div class="empty">没有匹配的行业，请调整筛选条件</div></td></tr>';
  $('export').disabled=!rows.length;
}
function detail(code) {
  const r=snap.rows.find(r=>r.code===code);
  if(!r) return;
  const series=data.prices[code],bench=data.prices[base];
  const values=Array.from({length:21},(_,i)=>R.point(series,bench,t-20+i).x);
  const m=Math.max(1,...values.map(Math.abs));
  const mapY=n=>65-n/m*53;
  const pts=values.map((n,i)=>[10+i*19.5,mapY(n)]);
  const plot=C.svg(410,130,C.rect(0,0,410,130,'#f7f9fd',8)+C.line(6,65,404,65,'#c4cfdf',1,'stroke-dasharray="4 4"')+
    `<polyline points="${pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="#3365ee" stroke-width="2.5" stroke-linejoin="round"/>`+
    C.circle(...pts[20-span],4,'white','stroke="#3365ee" stroke-width="2"')+C.circle(...pts[20],4.5,'#3365ee'),'class="detail-plot"');
  const pair=(label,a,b)=>`<div class="pair"><span>${label}</span><b>${a}　→　${b}</b></div>`;
  modal(r.name+' · '+codeText(code),`<div class="item-head"><span class="detail-code">${sources[source]} · ${R.names[base]}基准</span>${chip(r.q)}</div>
    ${pair('比较日期',snap.earlier.slice(5),snap.date.slice(5))}
    ${pair('所属象限',R.groups[r.prev.q],R.groups[r.q])}
    ${pair('相对强度',pct(r.prev.x),pct(r.x))}
    ${pair('动量（百分点）',signed(r.prev.y),signed(r.y))}
    <h3>近 20 个交易日的相对强度</h3>${plot}
    <p class="note">虚线为零线，空心点对应 ${snap.earlier}。${code==='sh512690'?'白酒使用酒类 ETF 作为近似代表。':''}${source==='demo'?'当前为模拟序列。':''}</p>`);
}

function help() {
  modal('指标说明',`<h3>如何读图</h3><p>每个点代表一个行业 ETF。越靠右，近 20 个交易日相对基准越强。越靠上，近 5 个交易日跑赢基准越多。</p>
    ${['中期、短期均跑赢基准。','中期仍领先，短期开始落后。','中期、短期均跑输基准。','中期仍落后，短期已经跑赢。'].map((desc,q)=>`<p>${chip(q)}　${desc}</p>`).join('')}
    <h3>轮动轨迹</h3><p>空心圆是比较日的位置，箭头指向当前实心点。图中最多标出 6 个跨象限且位移最大的行业。切换近一周、两周或一月，分别与 5、10、20 个交易日前比较，坐标计算周期不变。</p>
    <h3>计算方式</h3><p>横轴 =（ETF 的 20 日价格比 ÷ 基准的 20 日价格比 − 1）× 100%。价格比为当日收盘价除以 20 个交易日前的收盘价。</p>
    <p>纵轴 = ETF 的 5 日涨跌幅 − 基准的 5 日涨跌幅，单位为百分点。两个轴上等于零的点分别归入右侧和上方。位移按横纵坐标差的欧氏距离计算。</p>
    <p>指数卡片的虚线是 60 日收盘均线。偏离 =（收盘价 ÷ 60 日均价 − 1）× 100%。点击卡片可切换基准。</p>
    <details><summary>查看观察池与代理 ETF</summary><p>每个行业用一只 ETF 近似代表。白酒采用酒类 ETF，持仓范围可能更广。不同主题成分可能重叠。</p>
    ${R.symbols.map(c=>`<div class="pair"><span>${R.names[c]}</span><b>${codeText(c)}</b></div>`).join('')}</details>
    <p class="note">本页按以上规则计算，不提供 AI 预测。参考图未公布原始公式，示例中的历史数据为模拟。</p>`);
}
function download(blob,name) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob); a.download=name;
  a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function downloadCSV() {
  const csv=['日期,比较日,数据源,基准,行业,代码,当前象限,比较日象限,相对强度(%),动量(百分点),位移',
    ...visibleRows().map(r=>[snap.date,snap.earlier,sources[source],R.names[base],r.name,codeText(r.code),R.groups[r.q],R.groups[r.prev.q],r.x.toFixed(4),r.y.toFixed(4),r.distance.toFixed(4)].join(','))];
  download(new Blob(['\uFEFF'+csv.join('\r\n')],{type:'text/csv;charset=utf-8'}),'行业明细_'+sources[source]+'_'+snap.date+'.csv');
}
function exampleCSV() {
  const sample=createDemo(), rows=['date,code,close'];
  sample.dates.forEach((date,i)=>R.symbols.forEach(c=>rows.push([date,codeText(c),sample.prices[c][i].toFixed(8)].join(','))));
  download(new Blob([rows.join('\r\n')],{type:'text/csv'}),'模拟日线_导入模板.csv');
}
function dataOptions() {
  const item=(k,ico,title,desc)=>`<button class="source-item" data-source="${k}">${icon(ico)}<span><strong>${title}</strong><small>${desc}</small></span>${icon(source===k?'check':'right')}</button>`;
  modal('数据来源',`<p>当前使用${sources[source]}，最新日期为 ${data.dates.at(-1)}。${source==='demo'?'示例按参考图近似复原，仅供体验。':''}</p>
    ${item('fuyao','cloud','同步同花顺日线','通过扶摇获取 ETF 和指数，需服务端密钥')}
    ${item('tencent','cloud','同步腾讯日线','使用公开行情接口，可能受网络限制')}
    ${item('csv','file','导入本地 CSV','文件在浏览器内处理，无需上传')}
    ${item('demo','grid','使用示例数据','恢复参考图的 21 个行业，清除本地行情缓存')}
    <div role="status" id="feedback"></div>
    <details><summary>导入格式与同步说明</summary><p>UTF-8 编码，表头为 date,code,close。日期格式 YYYY-MM-DD，代码如 000300.SH，ETF 建议使用前复权收盘价。需沪深300、至少一只行业 ETF、至少 41 个共同交易日。观察池见指标说明。</p>
    <p><button class="inline" id="example">下载模拟日线模板</button></p>
    <p>同步须通过 start.cmd 启动本地服务。仅在点击时请求行情，5 分钟内重复请求使用缓存。数据保存在当前浏览器。行情未齐或取数失败时保留原数据。</p></details>`);
  $('example').onclick=exampleCSV;
  if(syncPending) setBusy(true);
  document.querySelectorAll('[data-source]').forEach(button=>button.onclick=()=>{
    const key=button.dataset.source;
    if(key==='demo') {
      try { localStorage.removeItem(cacheKey); } catch {}
      base=R.baseCode; span=5; trace=$('trace').checked=true;
      setData(createDemo(),'demo'); $('modal').close();
    } else if(key==='csv') $('file').click();
    else sync(key);
  });
}
function setBusy(busy) {
  syncPending=busy;
  document.querySelectorAll('[data-source]').forEach(b=>b.disabled=busy);
  if($('feedback') && busy) $('feedback').textContent='正在获取日线，请稍候…';
}
function applyMarket(payload,key) {
  setData(payload,key);
  let saved=true;
  try {localStorage.setItem(cacheKey,JSON.stringify({data:payload,key}));} catch {saved=false;}
  if($('feedback')) $('modal').close();
  notify('已载入 '+data.dates.length+' 个交易日'+(saved?'':'，当前浏览器无法保存缓存'));
}
function report(msg) {
  if($('modal').open && $('feedback')) $('feedback').textContent=msg;
  else notify(msg);
}
async function sync(key) {
  if(location.protocol==='file:') return report('双击项目中的 start.cmd 启动服务后可同步，也可直接导入 CSV。');
  setBusy(true);
  try {
    const response=await fetch('/api/'+key,{method:'POST',headers:{'X-Market-Action':'sync'},signal:AbortSignal.timeout(30000)});
    const payload=await response.json();
    if(!response.ok) return report(payload.error||'日线同步失败，当前行情未变。');
    applyMarket(payload,key);
  } catch {report('无法连接行情服务。请检查本地服务或导入 CSV。');}
  finally {setBusy(false);}
}
$('file').onchange=async()=>{
  const f=$('file').files[0]; if(!f) return;
  $('file').value='';
  if(f.size>8*1024*1024) return report('文件过大，请选择 8 MB 以内的 CSV。');
  try { applyMarket(R.fromCSV(await f.text()),'csv'); }
  catch(e) {report(e.message);}
};
async function exportPNG() {
  const W=1180,H=1080;
  const {text,rect,circle,colors}=C;
  let page=rect(0,0,W,H,'#fff')+
    text(51,66,'行业轮动象限图',32,'#172237',700,'start')+
    text(1128,63,'见微   /   '+sources[source]+'    '+snap.date,17,'#50617b',500,'end')+
    text(52,104,`${snap.rows.length} 个行业 ETF    ·    相对${R.names[base]}    ·    ${snap.earlier} 至 ${snap.date}${trace?'    ·    箭头标注跨象限位移前 6 名':''}`,17,'#62728a',400,'start')+
    '<g transform="translate(27 124)">'+C.plot(snap,1118,601,{trace,filter})+'</g>';
  R.groups.forEach((g,i)=>{
    const x=51+i*274;
    page+=rect(x,750,257,66,colors[i].wash,11)+circle(x+24,783,6,colors[i].dot)+
      text(x+41,790,g,19,'#1c2c47',600,'start')+text(x+103,792,snap.current[i],25,'#1c2c47',650)+
      text(x+235,789,previousLabel[span]+' '+snap.past[i],16,'#62718a',400,'end');
  });
  page+=text(52,862,'主要指数    /    虚线为 60 日均线',18,'#41516a',550,'start');
  indexCodes.forEach((code,i)=>{
    const x=51+i*274,stats=R.indexStats(data.prices[code],t);
    page+=rect(x,881,257,120,'#f6f8fc',12)+text(x+15,912,R.names[code],17,'#293852',600,'start');
    if(!stats) { page+=text(x+15,945,'未导入',16,'#8996a6',400,'start'); return; }
    page+=text(x+15,945,money(stats.close),21,'#192944',650,'start')+
      text(x+15,977,pct(stats.change),17,stats.change<0?'#159575':'#dc493d',550,'start')+
      '<g transform="translate('+(x+132)+' 903)">'+C.spark(stats,'line'+i,110,50)+'</g>'+
      text(x+242,977,stats.bias===null?'不足 60 日':'偏离 '+pct(stats.bias,1),14,'#69788a',500,'end');
  });
  page+=text(52,1047,source==='demo'?'示例数据 · 点位近似复原，历史数据模拟':'数据来源 · '+sources[source],15,'#6b7a92',400,'start')+
    text(1128,1047,'仅供研究，不构成投资建议',15,'#6b7a92',400,'end');
  const svg=C.svg(W,H,page), name='行业轮动_'+sources[source]+'_'+snap.date+'.png';
  const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}));
  try {
    const img=new Image(); img.src=url; await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=2*W; canvas.height=2*H;
    canvas.getContext('2d').drawImage(img,0,0,2*W,2*H);
    const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!png) throw Error();
    download(png,name);
  } catch {notify('图片生成失败，请使用新版浏览器重试。');}
  finally {URL.revokeObjectURL(url);}
}
function zoom() {
  const expanded=document.body.classList.toggle('zoom');
  const title=expanded?'还原图表':'放大图表';
  $('expand').innerHTML=icon(expanded?'shrink':'expand');
  $('expand').title=title;
  $('expand').setAttribute('aria-label',title);
  renderPlot();
}
$('expand').onclick=zoom;
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('modal').open&&document.body.classList.contains('zoom')) zoom();
});
$('trace').onchange=()=>{trace=$('trace').checked;renderPlot();};
$('export').onclick=()=>table?downloadCSV():exportPNG();
$('navChart').onclick=()=>switchView(false);
$('navRows').onclick=()=>switchView(true);
$('showAll').onclick=()=>switchView(true,Boolean(snap.movers.length));
$('trackHelp').onclick=$('help').onclick=help;
$('source').onclick=dataOptions;
$('benchmark').onchange=()=>{base=$('benchmark').value;filter=null;render();};
$('date').onchange=()=>{t=Number($('date').value);render();};
$('previous').onclick=()=>{t--;render();};
$('next').onclick=()=>{t++;render();};
$('spans').onclick=e=>{
  const btn=e.target.closest('[data-span]');
  if(btn) {span=Number(btn.dataset.span);render();}
};
$('summary').onclick=e=>{
  const btn=e.target.closest('[data-q]');
  if(btn) {const q=Number(btn.dataset.q);filter=filter===q?null:q;render();}
};
$('tiles').onclick=e=>{
  const btn=e.target.closest('[data-base]');
  if(btn) {base=btn.dataset.base;filter=null;render();notify('比较基准已切换为'+R.indices[base]);window.scrollTo({top:0,behavior:'smooth'});}
};
$('query').oninput=renderTable;
$('all').onclick=()=>{movedOnly=false;filter=null;$('query').value='';render();};
$('changes').onclick=()=>{movedOnly=true;renderTable();};
$('columns').onclick=e=>{
  const by=e.target.closest('[data-sort]')?.dataset.sort;
  if(by) {descending=sort===by?!descending:true;sort=by;renderTable();}
};
for(const id of ['chart','body','movers']) $(id).onclick=e=>{
  const item=e.target.closest('[data-code]');
  if(item) detail(item.dataset.code);
};
function init() {
  try {
    const stored=JSON.parse(localStorage.getItem(cacheKey));
    if(stored && ['csv','fuyao','tencent'].includes(stored.key)) {
      const {dates,prices}=stored.data;
      if(!dates.every(R.validDate)) throw Error();
      const history={};
      for(const c of R.symbols) if(prices[c])
        history[c]=Object.fromEntries(dates.map((date,i)=>[date,prices[c][i]]));
      return setData(R.align(history),stored.key);
    }
  } catch {}
  setData(createDemo(),'demo');
}
init();
if(location.hash==='#rows') switchView(true);
new ResizeObserver(renderPlot).observe($('chart'));
