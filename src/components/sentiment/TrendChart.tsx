import {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {pct} from '../../lib/sentiment.ts';
import type {TrendDay, TrendMode} from '../../lib/sentiment.ts';

interface Props {
  days: TrendDay[];
  mode: TrendMode;
  selected: number;
  historyNote: string;
  pending: boolean;
  missing?: string[];
  onSelect: (index: number) => void;
  onMode: (mode: TrendMode) => void;
  onLoadHistory: () => void;
}

interface Slot {
  date: string;
  day?: TrendDay;
}

export function TrendChart({days, mode, selected, historyNote, pending, missing = [], onSelect, onMode, onLoadHistory}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Missing trading sessions keep a slot in the timeline so a line is never drawn
  // across the gap between the sessions before and after it.
  const slots = useMemo<Slot[]>(() => {
    const byDate = new Map<string, TrendDay | undefined>();
    for (const d of days) byDate.set(d.date, d);
    for (const date of missing) if (!byDate.has(date)) byDate.set(date, undefined);
    return [...byDate.keys()].sort().map(date => ({date, day: byDate.get(date)}));
  }, [days, missing]);

  const chart = useMemo(() => {
    if (!slots.length) return {w: 260, shapes: '', path: ''};
    const rate = mode === 'rate', w = Math.max(260, width);
    const step = (w - 40) / slots.length;
    const peak = Math.max(0, ...days.map(d => Math.max(d.opened, d.sealed)));
    const scale = rate ? 1 : Math.max(4, Math.ceil(peak / 20) * 20);
    const x = (i: number) => 36 + step * (i + .5), y = (v: number) => 174 - v / scale * 154;
    let shapes = '', path = '';
    for (let i = 0; i <= 4; i++) {
      const v = scale * i / 4;
      shapes += '<path stroke="#edf0f6" d="M36 ' + y(v) + ' H' + (w - 4) + '"/><text x="29" y="' + (y(v) + 4) +
        '" text-anchor="end">' + (rate ? i * 25 + '%' : v) + '</text>';
    }
    let lastLabel = -Infinity;
    slots.forEach((slot, i) => {
      if ((x(i) - lastLabel >= 43 && x(slots.length - 1) - x(i) >= 43) || i === slots.length - 1) {
        shapes += '<text x="' + x(i) + '" y="196" text-anchor="middle">' + slot.date.slice(5).replace('-', '/') + '</text>';
        lastLabel = x(i);
      }
      const d = slot.day;
      if (!d) return;
      if (rate) {
        if (d.sealRate == null) return;
        const previous = slots[i - 1]?.day;
        path += (previous && previous.sealRate != null ? 'L' : 'M') + x(i) + ' ' + y(d.sealRate);
        shapes += '<circle cx="' + x(i) + '" cy="' + y(d.sealRate) + '" r="3.5" fill="#386dee"/>';
      } else {
        const size = Math.min(18, step * .32);
        [d.sealed, d.opened].forEach((v, j) => {
          shapes += '<rect x="' + (x(i) + (j ? 1 : -size - 1)) + '" y="' + y(v) + '" width="' + size +
            '" height="' + (174 - y(v)) + '" rx="2" fill="' + (j ? '#99a9c5' : '#eb655c') + '"/>';
        });
      }
    });
    return {w, shapes, path};
  }, [slots, days, mode, width]);

  const active = days.length ? days[Math.min(selected, days.length - 1)] : undefined;
  const activeDate = active?.date;
  const dayIndex = useMemo(() => new Map(days.map((d, i) => [d.date, i])), [days]);
  return (
    <>
      <section className="card">
        <div className="heading">
          <h2>近 10 日走势</h2>
          <div className="segments" id="modes" hidden={!days.length}>
            <button data-mode="count" className={mode === 'count' ? 'active' : ''} aria-pressed={mode === 'count'}
              onClick={() => onMode('count')}>涨停与炸板</button>
            <button data-mode="rate" className={mode === 'rate' ? 'active' : ''} aria-pressed={mode === 'rate'}
              onClick={() => onMode('rate')}>封板率</button>
          </div>
        </div>
        <div id="trend" ref={ref}>
          {days.length > 0 && (
            <>
              <div className="historyLabel" aria-live="polite">
                {active && (
                  <>
                    <b>{active.date}</b>
                    <span className="key"><i style={{background: '#e8584e'}} />涨停 {active.sealed}</span>
                    <span className="key"><i style={{background: '#8596b3'}} />炸板 {active.opened}</span>
                    <span className="key"><i style={{background: '#386dee'}} />封板率 {pct(active.sealRate)}</span>
                  </>
                )}
              </div>
              <svg viewBox={'0 0 ' + chart.w + ' 204'} fontSize="11" fill="#76869c" aria-hidden="true"
                dangerouslySetInnerHTML={{__html: chart.shapes + (chart.path ? '<path d="' + chart.path + '" stroke="#386dee" stroke-width="2.4" fill="none"/>' : '')}} />
              <div className="trendHits">
                {slots.map(slot => {
                  const i = dayIndex.get(slot.date);
                  return i === undefined
                    ? <span key={slot.date} aria-hidden="true" style={{flex: 1, minWidth: 0}} />
                    : (
                      <button key={slot.date} className={slot.date === activeDate ? 'selected' : ''}
                        aria-label={slot.day!.date + ' 涨停 ' + slot.day!.sealed + ' 炸板 ' + slot.day!.opened + ' 封板率 ' + pct(slot.day!.sealRate)}
                        onFocus={() => onSelect(i)} onPointerEnter={() => onSelect(i)} onClick={() => onSelect(i)} />
                    );
                })}
              </div>
            </>
          )}
        </div>
        <div id="historyPrompt" hidden={days.length > 0 && missing.length === 0}>
          <p id="historyNote">{historyNote}</p>
          <button id="loadHistory" disabled={pending} onClick={onLoadHistory}>
            {missing.length ? '重试补取缺失交易日' : '加载历史数据'}
          </button>
        </div>
      </section>
    </>
  );
}
