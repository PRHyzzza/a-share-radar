'use strict';
const $=id=>document.getElementById(id);
const fmt=n=>n==null?'—':n.toLocaleString('zh-CN');
const pct=v=>v==null?'—':(v*100).toFixed(1)+'%';
const sign=n=>(n>0?'+':'')+n.toFixed(2)+'%';
const time=t=>new Date(t+28800000).toISOString().slice(11,16);
const fileMode=location.protocol==='file:';
const levels=['首板','二板','三板','四板','五板以上'];
const palette=['#16a578','#68c3a9','#a6b5ce','#f0a266','#e55950'];
const labels=['冰点','偏冷','分化','偏热','过热'];
const bins=['≤-7','-7~-5','-5~-3','-3~0','平盘','0~3','3~5','5~7','≥7'];
let state, demo=false, pending=false, days=[], mode='count', selected=0;
function example() {
  const date='2026-12-08', timestamp=Date.parse(date+'T15:00:00+08:00');
  return {
    board:{date,timestamp,sealed:68,opened:23,touched:91,sealRate:68/91,highest:8,
      levels:[48,12,5,1,2].map((count,i)=>({level:i+1,count,rate:[null,.255,.333,.2,.4][i]}))},
    market:{date,timestamp,up:3459,down:1726,flat:102,total:5287,universe:5356,
      median:.71,turnover:1856732000000,bins:[46,137,314,1229,102,2431,637,225,166]},
    warnings:[]
  };
}
function sampleHistory() {
  const dates=['11-25','11-26','11-27','11-30','12-01','12-02','12-03','12-04','12-07','12-08'];
  return dates.map((day,i)=>{
    const sealed=[39,52,44,61,76,51,37,43,57,68][i],opened=[28,22,24,18,26,31,34,26,21,23][i];
    return {date:'2026-'+day,sealed,opened,sealRate:sealed/(sealed+opened)};
  });
}
function scoreOf({market:m,board:b}) {
  if(!m || !b || b.date!==m.date || b.sealRate==null) return null;
  return Math.round(60*m.up/m.total+40*b.sealRate);
}
function gauge(data) {
  const score=scoreOf(data);
  const band=score==null?null:Math.min(Math.floor(score/20),4);
  const point=(v,r)=>{
    const rad=Math.PI*(v/100-1);
    return (150+r*Math.cos(rad)).toFixed(2)+' '+(132+r*Math.sin(rad)).toFixed(2);
  };
  const arcs=palette.map((color,i)=>'<path stroke="'+color+'" stroke-width="16" fill="none" d="M'+point(i*20+.6,116)+' A116 116 0 0 1 '+point(i*20+19.4,116)+'"/>').join('');
  const pointer=score==null?'':'<path d="M'+point(score,99)+' L'+point(score,132)+'" stroke="white" stroke-width="8" stroke-linecap="round"/><path d="M'+point(score,99)+' L'+point(score,132)+'" stroke="#20334b" stroke-width="4" stroke-linecap="round"/>';
  const label=score==null?'数据不足':labels[band];
  $('dial').innerHTML='<svg viewBox="0 0 300 166" role="img" aria-label="情绪温度 '+(score??'未知')+' '+label+'">'+arcs+pointer+
    '<g text-anchor="middle"><text x="150" y="105" fill="#172237" font-weight="650" font-size="54">'+(score??'—')+'</text>'+
    '<text x="150" y="135" fill="'+(band===null||band===2?'#61728b':band<2?'#108264':'#cf5140')+'" font-size="17" font-weight="600">'+label+'</text>'+
    '<g fill="#74839b" font-size="12"><text x="34" y="154">冷 0</text><text x="266" y="154">100 热</text></g></g></svg>';
  $('composition').innerHTML='<span>上涨占比 <b>'+pct(data.market?data.market.up/data.market.total:null)+'</b></span><span>封板率 <b>'+pct(data.board?.sealRate)+'</b></span>';
}
function distribution(m) {
  $('coverage').textContent=m?'有效 '+fmt(m.total)+' / '+fmt(m.universe)+' 只':'暂无快照';
  if(!m) { $('breadth').innerHTML='<p class="missing">全市场快照不可用</p>'; return; }
  const max=Math.max(...m.bins);
  const bars=m.bins.map((n,i)=>{
    const color=i<4?'#15996e':i>4?'#e4584f':'#93a2b8';
    const h=n===0?0:Math.max(2,102*n/max);
    return '<div class="bin" style="color:'+color+'" title="'+bins[i]+(i===4?'':'%')+' · '+fmt(n)+' 家">'+fmt(n)+'<i style="height:'+h+'px"></i><small>'+bins[i]+'</small></div>';
  }).join('');
  $('breadth').innerHTML='<div class="legend"><span class="down">下跌 <b>'+fmt(m.down)+'</b></span><span>平盘 <b>'+fmt(m.flat)+'</b></span><span class="up">上涨 <b>'+fmt(m.up)+'</b></span></div>'+
    '<div class="split">'+[m.down,m.flat,m.up].map((v,i)=>v?'<span style="flex:'+v+';background:'+['#21aa80','#c0cbdc','#ee6157'][i]+'"></span>':'').join('')+'</div>'+
    '<div class="histogram" aria-label="涨跌幅分布，单位为百分比">'+bars+'</div>'+
    '<div class="metrics"><span>涨跌幅中位数 <b>'+sign(m.median)+'</b></span><span>涨跌比 <b>'+(m.down?(m.up/m.down).toFixed(2):'—')+'</b></span><span>成交额 <b>'+(m.turnover==null?'—':fmt(Math.round(m.turnover/1e8))+' 亿')+'</b></span></div>';
}
function ladder(b) {
  $('boardDate').textContent=b?b.date+' · 按封板家数':'暂无涨停统计';
  const rows=[
    ['触及涨停',b?.touched,'家','盘中触板总数',''],
    ['涨停',b?.sealed,'家','仍封住涨停','up'],
    ['炸板',b?.opened,'家','触板后打开','down'],
    ['封板率',pct(b?.sealRate),'','涨停 / 触板',''],
    ['最高连板',b?.highest,'板','按精确板数统计','']
  ];
  $('indicators').innerHTML=rows.map(([name,value,unit,desc,cls])=>
    '<div class="stat"><span>'+name+'</span><b class="'+cls+'">'+(value??'—')+'<small>'+unit+'</small></b><em>'+desc+'</em></div>').join('');
  if(!b){ $('levels').innerHTML='<p class="missing">暂无连板数据</p>';return; }
  const max=Math.max(1,...b.levels.map(row=>row.count??0));
  $('levels').innerHTML='<div class="skyline"><span>高度</span><span></span><span>家数</span><span>晋级率</span></div>'+
    b.levels.map(({level,count,rate},i)=>'<div class="tier"><span>'+levels[level-1]+'</span><i style="--width:'+((count??0)/max*100)+'%;--color:'+['#4574ee','#5884ef','#7099fa','#87a8fa','#a2bdfb'][i]+'"></i><b>'+fmt(count)+'</b><span>'+pct(rate)+'</span></div>').join('');
}
function selectDay(i) {
  selected=i;
  const d=days[i];
  const key=(color,text)=>'<span class="key"><i style="background:'+color+'"></i>'+text+'</span>';
  $('details').innerHTML='<b>'+d.date+'</b>'+key('#e8584e','涨停 '+d.sealed)+key('#8596b3','炸板 '+d.opened)+key('#386dee','封板率 '+pct(d.sealRate));
  document.querySelectorAll('.trendHits button').forEach((el,j)=>el.classList.toggle('selected',i===j));
}
function renderTrend() {
  $('historyPrompt').hidden=$('modes').hidden=false;
  $('trend').replaceChildren();
  $('modes').hidden=!days.length;
  $('historyPrompt').hidden=!!days.length;
  if(!days.length) return;
  $('modes').querySelectorAll('button').forEach(b=>{
    b.classList.toggle('active',b.dataset.mode===mode);
    b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
  });
  const rate=mode==='rate', w=Math.max(260,$('trend').clientWidth);
  const step=(w-40)/days.length;
  const scale=rate?1:Math.max(4,Math.ceil(Math.max(...days.map(d=>Math.max(d.opened,d.sealed)))/20)*20);
  const x=i=>36+step*(i+.5), y=v=>174-v/scale*154;
  let shapes='',line='';
  for(let i=0;i<=4;i++) {
    const v=scale*i/4;
    shapes+='<path stroke="#edf0f6" d="M36 '+y(v)+' H'+(w-4)+'"/><text x="29" y="'+(y(v)+4)+'" text-anchor="end">'+(rate?i*25+'%':v)+'</text>';
  }
  let lastLabel=-Infinity;
  days.forEach((d,i)=>{
    if((x(i)-lastLabel>=43 && x(days.length-1)-x(i)>=43) || i===days.length-1) {
      shapes+='<text x="'+x(i)+'" y="196" text-anchor="middle">'+d.date.slice(5).replace('-','/')+'</text>';
      lastLabel=x(i);
    }
    if(rate) {
      if(d.sealRate==null) return;
      line+=(days[i-1]?.sealRate!=null?'L':'M')+x(i)+' '+y(d.sealRate);
      shapes+='<circle cx="'+x(i)+'" cy="'+y(d.sealRate)+'" r="3.5" fill="#386dee"/>';
    } else {
      const size=Math.min(18,step*.32);
      [d.sealed,d.opened].forEach((v,j)=>{
        shapes+='<rect x="'+(x(i)+(j?1:-size-1))+'" y="'+y(v)+'" width="'+size+'" height="'+(174-y(v))+'" rx="2" fill="'+(j?'#99a9c5':'#eb655c')+'"/>';
      });
    }
  });
  $('trend').innerHTML='<div class="historyLabel" id="details" aria-live="polite"></div><svg viewBox="0 0 '+w+' 204" font-size="11" fill="#76869c" aria-hidden="true">'+shapes+
    (line?'<path d="'+line+'" stroke="#386dee" stroke-width="2.4" fill="none"/>':'')+'</svg><div class="trendHits"></div>';
  const hits=$('trend').querySelector('.trendHits');
  days.forEach((d,i)=>{
    const button=document.createElement('button');
    button.setAttribute('aria-label',d.date+' 涨停 '+d.sealed+' 炸板 '+d.opened+' 封板率 '+pct(d.sealRate));
    button.onfocus=button.onpointerenter=button.onclick=()=>selectDay(i);
    hits.append(button);
  });
  selectDay(Math.min(selected,days.length-1));
}
function render() {
  const {board:b,market:m,warnings}=state;
  $('empty').hidden=true;
  $('panels').hidden=false;
  $('export').disabled=false;
  $('stamp').textContent=(m||b).date+(m?' '+time(m.timestamp):'')+(demo?' · 示例':'');
  $('feedName').textContent=demo?'示例数据':'同花顺扶摇';
  document.querySelector('.status').classList.toggle('live',!demo);
  $('note').textContent=demo?'示例数据 · 所有数值均为模拟':'同花顺扶摇 · 北京时间 · 快照分批采集，缓存 60 秒';
  gauge(state);
  distribution(m);
  ladder(b);
  renderTrend();
  message(warnings.join(' '));
}
function message(text) {
  $('message').textContent=text;
  $('message').hidden=!text;
}
function showExample() {
  if(pending) return;
  demo=true;
  state=example();
  days=sampleHistory();
  selected=days.length-1;
  render();
}
function lock(busy) {
  pending=busy;
  for(const id of ['refresh','source','sample','loadHistory']) $(id).disabled=busy;
  $('panels').setAttribute('aria-busy',String(busy));
}
async function request(path,ms) {
  const response=await fetch('/api/sentiment'+path,{method:'POST',headers:{'X-Market-Action':'sync'},signal:AbortSignal.timeout(ms)});
  const payload=await response.json();
  if(!response.ok) throw Error(payload.error || '行情请求失败。');
  return payload;
}
function friendly(e) {
  return e.name==='TimeoutError'?'行情请求超时。':/^[\u4e00-\u9fff]/.test(e.message)?e.message:'无法访问行情服务，请检查本地服务。';
}
async function refresh() {
  if(pending) return;
  if(fileMode) return message('文件模式仅显示示例。通过 start.cmd 启动本地服务即可同步。');
  lock(true);
  if(state) message('正在请求同花顺行情…');
  else {
    $('waiting').textContent='正在获取全 A 行情…';
    $('issue').textContent='正在同步涨停统计和个股快照';
    $('sample').hidden=true;
  }
  try {
    const next=await request('',30000);
    if(demo || state?.board?.date!==next.board?.date) days=[];
    if(days.length && next.board?.date===days.at(-1).date) days[days.length-1]=next.board;
    demo=false;
    state=next;
    render();
  } catch(e) {
    if(state) message(friendly(e)+' 保留上次显示的数据。');
    else {
      $('waiting').textContent='行情同步失败';
      $('issue').textContent=friendly(e);
      $('sample').hidden=false;
    }
  } finally {lock(false);}
}
async function loadHistory() {
  if(pending || demo) return;
  lock(true);
  $('historyNote').textContent='正在同步交易日历与涨停统计…';
  try {
    const result=await request('/history',45000);
    days=result.days;
    selected=days.length-1;
    renderTrend();
    $('historyNote').textContent='按交易日加载最近 10 个收盘日的涨停统计。';
  } catch(e) {
    $('historyNote').textContent=friendly(e);
  } finally {lock(false);}
}
function modal(title,html) {
  $('modalTitle').textContent=title;
  $('content').innerHTML=html;
  $('modal').showModal();
}
$('help').onclick=$('formula').onclick=()=>modal('市场情绪 · 计算口径',
  '<h3>情绪温度</h3><p>自定义观察指标，取整后介于 0 与 100。上涨占比 × 60 ＋ 封板率 × 40，两项均取小数。以 20、40、60、80 分为界，依次为冰点、偏冷、分化、偏热、过热。缺少任一项或交易日不同就不计算。</p>'+
  '<h3>涨跌分布</h3><p>沪深北全 A 快照，剔除无成交或涨跌幅无效的记录。上涨占比为上涨家数除以有效家数，平盘计入分母。涨跌比为上涨家数除以下跌家数。分布横轴单位为 %，恰好 ±3%、±5%、±7% 计入离零更远的一档。</p>'+
  '<h3>涨停与连板</h3><p>涨停、炸板、封板率与各档晋级率均取自同花顺涨停统计，样本范围可能与行情快照不同。首板无晋级率。五板以上为合并档，最高连板仅取精确板数。横条按各档家数相对最大档绘制。</p>'+
  '<h3>近 10 日走势</h3><p>按上海交易日历取最近 10 个收盘日，15 点前不含当日。空值用 — 表示。示例与真实行情分开显示。</p>');
$('dismiss').onclick=()=>$('modal').close();
$('source').onclick=()=>{
  modal('数据来源','<button class="source-item" id="live">同花顺扶摇 · 同步市场情绪</button><button class="source-item" id="demo">示例数据 · 模拟行情</button>');
  $('live').onclick=()=>{$('modal').close();refresh();};
  $('demo').onclick=()=>{$('modal').close();showExample();};
};
$('modes').onclick=e=>{
  const button=e.target.closest('[data-mode]');
  if(button){ mode=button.dataset.mode;renderTrend(); }
};
$('sample').onclick=showExample;
$('refresh').onclick=refresh;
$('loadHistory').onclick=loadHistory;
window.addEventListener('resize',()=>{if(days.length) renderTrend();});
$('export').onclick=()=>{
  if(!state) return;
  const {board:b,market:m}=state;
  const rows=[['来源','快照日期','涨停统计日期','情绪温度','上涨','平盘','下跌','有效家数','涨跌幅中位数(%)','成交额(元)','触板','涨停','炸板','封板率','最高连板',...levels,...levels.slice(1).map(l=>l+'晋级率')],
    [demo?'模拟示例':'同花顺扶摇',m?.date,b?.date,scoreOf(state),m?.up,m?.flat,m?.down,m?.total,m?.median,m?.turnover,b?.touched,b?.sealed,b?.opened,b?.sealRate,b?.highest,
      ...levels.map((_,i)=>b?.levels[i]?.count),...levels.slice(1).map((_,i)=>b?.levels[i+1]?.rate)]];
  if(days.length) rows.push([],['交易日','涨停','炸板','封板率'],...days.map(d=>[d.date,d.sealed,d.opened,d.sealRate]));
  const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url; a.download='市场情绪_'+(demo?'示例_':'')+(m||b).date+'.csv'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
};
if(fileMode) showExample();
else refresh();
