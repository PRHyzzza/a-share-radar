import {bandOf, fmtPoints, labels, palette, pct, scoreNote, scoreOf, scoreParts} from '../../lib/sentiment.ts';
import type {SentimentPayload} from '../../shared/types.ts';

export function Gauge({state}: {state: SentimentPayload}) {
  const score = scoreOf(state);
  const band = bandOf(score);
  const note = scoreNote(state);
  const parts = score == null ? null : scoreParts(state);
  const point = (v: number, r: number) => {
    const rad = Math.PI * (v / 100 - 1);
    return (150 + r * Math.cos(rad)).toFixed(2) + ' ' + (132 + r * Math.sin(rad)).toFixed(2);
  };
  const arcs = palette.map((color, i) =>
    '<path stroke="' + color + '" stroke-width="16" fill="none" d="M' + point(i * 20 + .6, 116) +
    ' A116 116 0 0 1 ' + point(i * 20 + 19.4, 116) + '"/>').join('');
  const pointer = score == null ? '' :
    '<path d="M' + point(score, 99) + ' L' + point(score, 132) + '" stroke="white" stroke-width="8" stroke-linecap="round"/>' +
    '<path d="M' + point(score, 99) + ' L' + point(score, 132) + '" stroke="#20334b" stroke-width="4" stroke-linecap="round"/>';
  const label = score == null || band == null ? '数据不足' : labels[band];
  const dial = '<svg viewBox="0 0 300 166" role="img" aria-label="情绪温度 ' + (score ?? '未知') + ' ' + label + '">' +
    arcs + pointer +
    '<g text-anchor="middle"><text x="150" y="105" fill="#172237" font-weight="650" font-size="54">' + (score ?? '—') + '</text>' +
    '<text x="150" y="135" fill="' + (band === null || band === 2 ? '#61728b' : band < 2 ? '#108264' : '#cf5140') + '" font-size="17" font-weight="600">' + label + '</text>' +
    '<g fill="#74839b" font-size="12"><text x="34" y="154">冷 0</text><text x="266" y="154">100 热</text></g></g></svg>';
  const m = state.market;
  return (
    <>
      <div id="dial" dangerouslySetInnerHTML={{__html: dial}} />
      <div id="composition">
        <span className="comp">
          <span>上涨占比 <b>{pct(m ? m.up / m.total : null)}</b></span>
          {parts && (
            <em className="contribution" data-part="up" title={'60 × ' + pct(m ? m.up / m.total : null)}>贡献 {fmtPoints(parts.up)} 分</em>
          )}
        </span>
        <span className="comp">
          <span>封板率 <b>{pct(state.board?.sealRate)}</b></span>
          {parts && (
            <em className="contribution" data-part="seal" title={'40 × ' + pct(state.board?.sealRate)}>贡献 {fmtPoints(parts.seal)} 分</em>
          )}
        </span>
      </div>
      {note && <p id="scoreNote" className="sub" style={{textAlign: 'center', marginTop: '8px'}}>{note}</p>}
    </>
  );
}
