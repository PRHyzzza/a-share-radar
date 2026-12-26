import {Chip} from '../Chip.tsx';
import {cls, codeText, previousLabel, signed} from '../../lib/format.ts';
import {formatAmountRatio, formatTurnover} from '../../shared/volume.ts';
import type {RotationRow, SortKey, Span} from '../../shared/types.ts';

const fields: [SortKey, string][] = [
  ['name', '行业 / 代码'], ['q', '当前象限'], ['prev', '对比象限'],
  ['x', '相对强度 (%)'], ['y', '动量 (百分点)'], ['distance', '位移'],
  ['turnover', '成交额 (亿元)'], ['amountRatio', '20日额比']
];

interface Props {
  rows: RotationRow[];
  span: Span;
  movedOnly: boolean;
  sort: SortKey;
  descending: boolean;
  onAll: () => void;
  onChanges: () => void;
  onSort: (key: SortKey) => void;
  onSelect: (code: string) => void;
}

export function TableView({rows, span, movedOnly, sort, descending, onAll, onChanges, onSort, onSelect}: Props) {
  return (
    <div id="tableView">
      <div className="filters">
        <button id="all" className={!movedOnly ? 'active' : ''} onClick={onAll}>全部行业</button>
        <button id="changes" className={movedOnly ? 'active' : ''} onClick={onChanges}>仅看跨象限</button>
        <span id="found">共 {rows.length} 个行业</span>
      </div>
      <div className="scroll">
        <table>
          <thead id="columns">
            <tr>
              {fields.map(([key, label]) => (
                <th key={key}>
                  <button data-sort={key} onClick={() => onSort(key)}>
                    {key === 'prev' ? previousLabel[span] : label} {sort === key ? (descending ? '↓' : '↑') : '↕'}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody id="body">
            {rows.length ? rows.map(r => (
              <tr key={r.code} data-code={r.code} onClick={() => onSelect(r.code)}>
                <td><button className="rowname">{r.name}<small>{codeText(r.code)}</small></button></td>
                <td><Chip q={r.q}/></td>
                <td><Chip q={r.prev.q}/></td>
                <td className={cls(r.x)}>{signed(r.x)}</td>
                <td className={cls(r.y)}>{signed(r.y)}</td>
                <td>{r.distance.toFixed(2)}</td>
                <td>{formatTurnover(r.turnover)}</td>
                <td>{formatAmountRatio(r.amountRatio)}</td>
              </tr>
            )) : (
              <tr><td colSpan={fields.length}><div className="empty">没有匹配的行业，请调整筛选条件</div></td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
