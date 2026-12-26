import * as Rotation from '../../shared/rotation.ts';
import {spark} from '../../lib/charts.ts';
import {cls, money, pct} from '../../lib/format.ts';
import type {MarketData} from '../../shared/types.ts';

interface Props {
  data: MarketData;
  t: number;
  onPick: (code: string) => void;
}

export function IndexTiles({data, t, onPick}: Props) {
  return (
    <div id="tiles">
      {Rotation.indexCodes.map((code, i) => {
        const stats = Rotation.indexStats(data.prices[code], t);
        if (!stats) return (
          <button key={code} disabled className="card tile">
            <span><span className="index-name">{Rotation.indices[code]}</span>未导入</span>
          </button>
        );
        const html = spark(stats, 'spark' + i) + '<small>' +
          (stats.bias === null ? '不足 60 日' : '偏离 <b class="' + cls(stats.bias) + '">' + pct(stats.bias, 1) + '</b>') + '</small>';
        return (
          <button key={code} className="card tile" data-base={code} title={'使用' + Rotation.names[code] + '作为比较基准'}
            onClick={() => onPick(code)}>
            <span>
              <span className="index-name">{Rotation.indices[code]}</span>
              <strong>{money(stats.close)}</strong>
              <span className={'change ' + cls(stats.change)}>{pct(stats.change)}</span>
            </span>
            <span className="chartlet" dangerouslySetInnerHTML={{__html: html}} />
          </button>
        );
      })}
    </div>
  );
}
