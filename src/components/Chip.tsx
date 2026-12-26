import type {CSSProperties} from 'react';
import {groups} from '../shared/rotation.ts';
import {colors} from '../lib/charts.ts';

export function paletteStyle(q: number): CSSProperties {
  const c = colors[q];
  return {'--accent': c.dot, '--strong': c.strong, '--wash': c.wash} as CSSProperties;
}

export function Chip({q}: {q: number}) {
  return <span className="chip" style={paletteStyle(q)}>{groups[q]}</span>;
}
