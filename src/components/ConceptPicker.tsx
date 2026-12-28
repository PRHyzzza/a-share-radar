import {browserKey} from '../lib/access.ts';
import {useState} from 'react';
import type {SectorRef} from '../shared/radar.ts';
import {usePanel} from './sentiment/usePanel.ts';
import {ConceptRotation} from './ConceptRotation.tsx';

function parseCatalog(body: unknown): SectorRef[] | null {
  return Array.isArray(body) && body.length > 0 && body.every(r => r?.kind === 'cn_concept' &&
    /^ti\d{6}$/.test(r.code) && typeof r.name === 'string' && r.name.trim()) ? body : null;
}

const storeKey = 'jianwei.radar.concepts.1';
function readSaved(): SectorRef[] {
  try {
    return (parseCatalog(JSON.parse(localStorage.getItem(browserKey(storeKey)) ?? '[]')) ?? []).slice(0, 9);
  } catch { return []; }
}

interface PickerProps {
  examples?: SectorRef[];
  onSelect: (sector: SectorRef) => void;
  onLoad: (codes: string[]) => void;
}

export function ConceptPicker({examples, onSelect, onLoad}: PickerProps) {
  const [open, setOpen] = useState(false);
  const [rotation, setRotation] = useState(false);
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(() => examples ? [] : readSaved());
  const [volatile, setVolatile] = useState(false);
  const {load, retry} = usePanel(open, !!examples, '/api/radar/concepts', 0, parseCatalog);
  const catalog = examples ?? (load.status === 'ready' ? load.payload : null);
  const query = text.trim().toLowerCase();
  const results = catalog?.filter(r => r.name.toLowerCase().includes(query) || r.code.includes(query));
  const showRotation = !examples && rotation && saved.length > 0;
  function toggle(sector: SectorRef, added: boolean) {
    const next = added ? saved.filter(r => r.code !== sector.code) : [...saved, sector];
    setSaved(next);
    if (!next.length) setRotation(false);
    if (!examples) {
      try { localStorage.setItem(browserKey(storeKey), JSON.stringify(next)); setVolatile(false); }
      catch { setVolatile(true); }
    }
  }
  return <>
    <section className="card radar-picker">
      <div className="radar-line">
        <button className="radar-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '收起概念目录' : '搜索全部概念'} {open ? '−' : '+'}
        </button>
        {saved.map(s => <span className="radar-chip" key={s.code}>
          <button onClick={() => onSelect(s)}>{s.name}</button>
          <button aria-label={'移除' + s.name} onClick={() => toggle(s, true)}>×</button>
        </span>)}
        {saved.length > 0 && <button className="radar-link" onClick={() => onLoad(saved.map(s => s.code))}>加载自选日线</button>}
        {!examples && saved.length > 0 && <button className="radar-link" aria-expanded={rotation}
          title="用自选概念与沪深300基准展开独立轮动象限" onClick={() => setRotation(!rotation)}>自选轮动象限</button>}
        <small>{examples ? '示例自选仅本次有效' : volatile ? '浏览器无法保存，仅本次有效' : '本机自选'} · {saved.length}/9</small>
      </div>
      {open && (catalog ? <>
        <div className="radar-line"><input aria-label="搜索概念目录" placeholder="概念名称或代码" value={text}
          onChange={e => setText(e.target.value)}/><small>匹配 {results?.length} 个 · 最多显示前 24 个</small></div>
        <div className="radar-line">{results?.slice(0, 24).map(s => {
          const added = saved.some(r => r.code === s.code);
          return <span className="radar-chip" key={s.code}><button onClick={() => onSelect(s)}>{s.name}</button>
            <button disabled={!added && saved.length >= 9} aria-label={(added ? '取消自选' : '加入自选') + s.name}
              onClick={() => toggle(s, added)}>{added ? '✓' : '+'}</button></span>;
        })}</div>
      </> : load.status === 'error' ? <p role="alert">{load.message} <button onClick={retry}>重试</button></p>
        : <p role="status">正在获取概念目录…</p>)}
    </section>
    {showRotation && <ConceptRotation codes={saved.map(s => s.code)} onClose={() => setRotation(false)}/>}
  </>;
}
