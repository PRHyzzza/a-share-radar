import * as Rotation from '../../shared/rotation.ts';
import {circle, line, rect, svg} from '../../lib/charts.ts';
import {codeText, pct, signed, sourceLabels} from '../../lib/format.ts';
import {Chip} from '../Chip.tsx';
import {Icon} from '../Icon.tsx';
import type {MarketData, RotationRow, Snapshot, SourceKey, Span} from '../../shared/types.ts';

export function HelpContent() {
  const quadrants = ['中期、短期均跑赢基准。', '中期仍领先，短期开始落后。', '中期、短期均跑输基准。', '中期仍落后，短期已经跑赢。'];
  return (
    <>
      <h3>如何读图</h3>
      <p>每个点代表一个行业 ETF。越靠右，近 20 个交易日相对基准越强。越靠上，近 5 个交易日跑赢基准越多。</p>
      {quadrants.map((desc, q) => <p key={q}><Chip q={q}/>　{desc}</p>)}
      <h3>轮动轨迹</h3>
      <p>空心圆是比较日的位置，箭头指向当前实心点。图中最多标出 6 个跨象限且位移最大的行业。切换近一周、两周或一月，分别与 5、10、20 个交易日前比较，坐标计算周期不变。</p>
      <h3>计算方式</h3>
      <p>横轴 =（ETF 的 20 日价格比 ÷ 基准的 20 日价格比 − 1）× 100%。价格比为当日收盘价除以 20 个交易日前的收盘价。</p>
      <p>纵轴 = ETF 的 5 日涨跌幅 − 基准的 5 日涨跌幅，单位为百分点。两个轴上等于零的点分别归入右侧和上方。位移按横纵坐标差的欧氏距离计算。</p>
      <p>指数卡片的虚线是 60 日收盘均线。偏离 =（收盘价 ÷ 60 日均价 − 1）× 100%。点击卡片可切换基准。</p>
      <details>
        <summary>查看观察池与代理 ETF</summary>
        <p>每个行业用一只 ETF 近似代表。白酒采用酒类 ETF，持仓范围可能更广。不同主题成分可能重叠。</p>
        {Rotation.symbols.map(c => <div className="pair" key={c}><span>{Rotation.names[c]}</span><b>{codeText(c)}</b></div>)}
      </details>
      <p className="note">本页按以上规则计算，不提供 AI 预测。参考图未公布原始公式，示例中的历史数据为模拟。</p>
    </>
  );
}

interface DetailProps {
  row: RotationRow;
  snap: Snapshot;
  data: MarketData;
  base: string;
  source: SourceKey;
  t: number;
  span: Span;
}

export function DetailContent({row, snap, data, base, source, t, span}: DetailProps) {
  const series = data.prices[row.code], bench = data.prices[base];
  const values = Array.from({length: 21}, (_, i) => Rotation.point(series, bench, t - 20 + i).x);
  const m = Math.max(1, ...values.map(Math.abs));
  const mapY = (n: number) => 65 - n / m * 53;
  const pts = values.map((n, i) => [10 + i * 19.5, mapY(n)] as [number, number]);
  const plotSvg = svg(410, 130, rect(0, 0, 410, 130, '#f7f9fd', 8) +
    line(6, 65, 404, 65, '#c4cfdf', 1, 'stroke-dasharray="4 4"') +
    `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="#3365ee" stroke-width="2.5" stroke-linejoin="round"/>` +
    circle(...pts[20 - span], 4, 'white', 'stroke="#3365ee" stroke-width="2"') +
    circle(...pts[20], 4.5, '#3365ee'), 'class="detail-plot"');
  const pair = (label: string, a: string, b: string) => (
    <div className="pair"><span>{label}</span><b>{a}　→　{b}</b></div>
  );
  return (
    <>
      <div className="item-head">
        <span className="detail-code">{sourceLabels[source]} · {Rotation.names[base]}基准</span><Chip q={row.q}/>
      </div>
      {pair('比较日期', snap.earlier.slice(5), snap.date.slice(5))}
      {pair('所属象限', Rotation.groups[row.prev.q], Rotation.groups[row.q])}
      {pair('相对强度', pct(row.prev.x), pct(row.x))}
      {pair('动量（百分点）', signed(row.prev.y), signed(row.y))}
      <h3>近 20 个交易日的相对强度</h3>
      <div dangerouslySetInnerHTML={{__html: plotSvg}} />
      <p className="note">虚线为零线，空心点对应 {snap.earlier}。{row.code === 'sh512690' ? '白酒使用酒类 ETF 作为近似代表。' : ''}{source === 'demo' ? '当前为模拟序列。' : ''}</p>
    </>
  );
}

const sourceItems: [SourceKey, string, string, string][] = [
  ['fuyao', 'cloud', '同步同花顺日线', '通过获取 ETF 和指数，需服务端密钥'],
  ['tencent', 'cloud', '同步腾讯日线', '使用公开行情接口，可能受网络限制'],
  ['csv', 'file', '导入本地 CSV', '文件在浏览器内处理，无需上传'],
  ['demo', 'grid', '使用示例数据', '恢复参考图的 21 个行业，清除本地行情缓存']
];

interface SourceProps {
  source: SourceKey;
  latestDate: string;
  busy: boolean;
  feedback: string;
  onPick: (key: SourceKey) => void;
  onExample: () => void;
}

export function SourceModalContent({source, latestDate, busy, feedback, onPick, onExample}: SourceProps) {
  return (
    <>
      <p>当前使用{sourceLabels[source]}，最新日期为 {latestDate}。{source === 'demo' ? '示例按参考图近似复原，仅供体验。' : ''}</p>
      {sourceItems.map(([key, ico, title, desc]) => (
        <button key={key} className="source-item" data-source={key} disabled={busy} onClick={() => onPick(key)}>
          <Icon name={ico}/><span><strong>{title}</strong><small>{desc}</small></span><Icon name={source === key ? 'check' : 'right'}/>
        </button>
      ))}
      <div role="status" id="feedback">{busy ? '正在获取日线，请稍候…' : feedback}</div>
      <details>
        <summary>导入格式与同步说明</summary>
        <p>UTF-8 编码，表头为 date,code,close。日期格式 YYYY-MM-DD，代码如 000300.SH，ETF 建议使用前复权收盘价。需沪深300、至少一只行业 ETF、至少 41 个共同交易日。观察池见指标说明。</p>
        <p><button className="inline" id="example" onClick={onExample}>下载模拟日线模板</button></p>
        <p>同步须通过本地服务（pnpm start 或 pnpm dev）启动后使用。仅在点击时请求行情，5 分钟内重复请求使用缓存。数据保存在当前浏览器。行情未齐或取数失败时保留原数据。</p>
      </details>
    </>
  );
}
