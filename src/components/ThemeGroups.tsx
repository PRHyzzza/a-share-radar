import {useMemo, useState} from 'react';
import {overlap, themeClusters, type ThemeCluster} from '../shared/theme-clusters.ts';
import {stockIndex, type ThemeReview} from '../shared/theme-life.ts';
import type {RadarPayload, SectorRef} from '../shared/radar.ts';
import '../styles/themes.css';

export function GroupNote({broad}: {broad: SectorRef[]}) {
  return <div className="tg-note">
    每对概念至少有 2 只共同涨停股，且交集占并集至少 60% 才归为一组。组内按股票代码去重，不同组可能重叠。
    {!!broad.length && <div>单列宽泛标签 · {broad.map(s => s.name).join('、')}</div>}
  </div>;
}

export function GroupStocks({group, stocks}: {group: ThemeCluster; stocks: ThemeReview['stocks']}) {
  const [selection, setSelection] = useState('');
  const active = group.concepts.find(c => c.code === selection);
  const {up, broken} = active ?? group;
  const total = group.concepts.reduce((n,c) => n + c.up.length, 0);
  const ranked = [...up].sort((a,b) => (stocks[b]?.level ?? -1) - (stocks[a]?.level ?? -1) || a.localeCompare(b));
  const stock = (code: string) => <span key={code}>{stocks[code]?.name ?? '未匹配'} <small>{code}</small>
    {stocks[code]?.level != null && <b>{stocks[code].level} 板</b>}</span>;
  return <div className="tg-roster">
    <div className="tg-chips">
      <button aria-pressed={!active} onClick={() => setSelection('')}>组内去重 · {group.up.length} 涨停</button>
      {group.concepts.map(c => {
        const pair = overlap(c.up, group.anchor.up);
        return <button key={c.code} aria-pressed={selection === c.code} onClick={() => setSelection(c.code)}>
          {c.name} · {c.code === group.anchor.code ? '核心' : pair.shared + '/' + pair.union + ' 重合'}
        </button>;
      })}
    </div>
    <div className="tg-note">{active ? active.name + ' · ' + active.code.slice(2) + '.TI · 原始概念名单' :
      '涨停合计 ' + total + ' 次，去重后 ' + group.up.length + ' 只。重合数按与核心概念的交集 / 并集展示。'}</div>
    <div className="tg-pools">
      <div><strong>涨停 · {up.length} 只</strong><div>{ranked.map(stock)}</div></div>
      <div><strong>炸板 · {broken.length} 只</strong><div>{broken.map(stock)}</div></div>
    </div>
  </div>;
}

export function RadarThemes({data}: {data: RadarPayload}) {
  const [open,setOpen] = useState(false);
  const [mergedOnly,setMergedOnly] = useState(true);
  const [selected,setSelected] = useState('');
  const {groups,broad} = useMemo(() => themeClusters(data.rows),[data]);
  const merged = groups.filter(g => g.concepts.length > 1);
  const filtered = mergedOnly && merged.length ? merged : groups;
  const group = filtered.find(g => g.anchor.code === selected) ?? filtered[0];
  return <section className="card tg-live">
    <button className="tg-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>题材归并</strong><span>{groups.length} 组 · {merged.length} 组含多个概念</span><b>{open ? '收起 −' : '查看名单 +'}</b>
    </button>
    {open && <>
      <GroupNote broad={broad}/>
      <div className="tg-filter">
        {group && <select aria-label="选择题材组" value={group.anchor.code} onChange={e => setSelected(e.target.value)}>
          {filtered.map(g => <option key={g.anchor.code} value={g.anchor.code}>
            {g.anchor.name} · {g.concepts.length} 个概念 · {g.up.length} 家涨停
          </option>)}
        </select>}
        {!!merged.length && <label><input type="checkbox" checked={mergedOnly} onChange={e => setMergedOnly(e.target.checked)}/>只看多概念组</label>}
        <span>{data.date} · 仅展示当日归属</span>
      </div>
      {group ? <GroupStocks key={group.anchor.code} group={group} stocks={stockIndex(data)}/> : <p>没有可归组的概念。</p>}
    </>}
  </section>;
}
