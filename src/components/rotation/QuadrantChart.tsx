import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent, KeyboardEvent as ReactKeyboardEvent, FocusEvent as ReactFocusEvent} from 'react';
import {groups} from '../../shared/rotation.ts';
import {plot} from '../../lib/charts.ts';
import {pct, previousLabel, signed} from '../../lib/format.ts';
import {Chip} from '../Chip.tsx';
import type {Snapshot, Span} from '../../shared/types.ts';

interface Props {
  snap: Snapshot;
  span: Span;
  trace: boolean;
  bubbles: boolean;
  filter: number | null;
  focusCode: string | null;
  onFocusCode: (code: string | null) => void;
  onSelect: (code: string) => void;
}

function placeTip(tip: HTMLElement, x: number, y: number) {
  tip.style.left = Math.max(6, x + tip.offsetWidth + 22 > innerWidth ? x - tip.offsetWidth - 14 : x + 16) + 'px';
  tip.style.top = Math.max(6, Math.min(innerHeight - tip.offsetHeight - 8, y - tip.offsetHeight / 2)) + 'px';
}

export function QuadrantChart({snap, span, trace, bubbles, filter, focusCode, onFocusCode, onSelect}: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const posRef = useRef({x: 0, y: 0});
  const [size, setSize] = useState({w: 0, h: 0});
  const [tipCode, setTipCode] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setSize({w: el.clientWidth, h: el.clientHeight});
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Each render() in the original app called hideTip(), discarding hover state.
  useEffect(() => { setTipCode(null); }, [snap]);

  useLayoutEffect(() => {
    if (tipCode && tipRef.current) placeTip(tipRef.current, posRef.current.x, posRef.current.y);
  }, [tipCode]);

  const showTip = (code: string, x: number, y: number) => {
    posRef.current = {x, y};
    if (tipCode !== code) {
      setTipCode(code);
      onFocusCode(code);
    } else if (tipRef.current) {
      placeTip(tipRef.current, x, y);
    }
  };
  const hideTip = () => {
    if (tipCode !== null) setTipCode(null);
    if (focusCode !== null) onFocusCode(null);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const node = (e.target as HTMLElement).closest<HTMLElement>('.sector');
    if (node?.dataset.code) showTip(node.dataset.code, e.clientX, e.clientY);
    else hideTip();
  };
  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const node = (e.target as HTMLElement).closest<HTMLElement>('.sector');
    if (node?.dataset.code) onSelect(node.dataset.code);
  };
  const onFocus = (e: ReactFocusEvent<HTMLDivElement>) => {
    const node = (e.target as HTMLElement).closest<HTMLElement>('.sector');
    if (!node?.dataset.code) return;
    const {x, y} = node.getBoundingClientRect();
    showTip(node.dataset.code, x + 14, y + 14);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const node = (e.target as HTMLElement).closest<HTMLElement>('.sector');
    if (node?.dataset.code) onSelect(node.dataset.code);
  };

  const row = tipCode ? snap.rows.find(r => r.code === tipCode) : undefined;
  const html = useMemo(() => ({__html: size.w && size.h ? plot(snap, size.w, size.h, {trace, filter, bubbles}) : ''}),
    [snap, size.w, size.h, trace, filter, bubbles]);
  useLayoutEffect(() => {
    for (const el of boxRef.current?.querySelectorAll<SVGGElement>('[data-code]') ?? []) {
      el.classList.toggle('lit', el.dataset.code === focusCode);
      el.classList.toggle('faded', !!focusCode && el.dataset.code !== focusCode);
    }
  }, [html, focusCode]);
  return (
    <>
      <div className="chart" id="chart" ref={boxRef}
        onPointerMove={onPointerMove} onPointerLeave={hideTip} onClick={onClick}
        onFocus={onFocus} onBlur={hideTip} onKeyDown={onKeyDown}
        dangerouslySetInnerHTML={html} />
      {row ? (
        <div id="tip" role="tooltip" ref={tipRef}>
          <div className="item-head"><strong>{row.name} · {row.code.slice(2)}</strong><Chip q={row.q}/></div>
          <p>相对强度偏离<b>{pct(row.x)}</b></p><p>相对动量<b>{signed(row.y)} 个百分点</b></p>
          <p>{previousLabel[span]}<b>{groups[row.prev.q]}象限</b></p>
          {row.turnover != null && <p>成交额<b>{(row.turnover / 1e8).toFixed(2)} 亿</b></p>}
          {row.amountRatio != null && <p>对比前 20 日均额<b>{row.amountRatio.toFixed(2)} 倍</b></p>}
        </div>
      ) : null}
    </>
  );
}
