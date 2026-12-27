import * as Rotation from '../../shared/rotation.ts';
import * as Volume from '../../shared/volume.ts';
import {circle, colors, line, rect, svg} from '../../lib/charts.ts';
import {codeText, pct, signed, sourceLabels} from '../../lib/format.ts';
import {Chip} from '../Chip.tsx';
import {Icon} from '../Icon.tsx';
import type {MarketData, RotationRow, Snapshot, SourceKey, Span} from '../../shared/types.ts';

export function HelpContent() {
  const quadrants = ['中期、短期均跑赢基准。', '中期仍领先，短期开始落后。', '中期、短期均跑输基准。', '中期仍落后，短期已经跑赢。'];
  return (
    <>
      <h3>如何读图</h3>
      <p>每个点代表一只行业 ETF 或一个同花顺行业指数。越靠右，近 20 个交易日相对基准越强。越靠上，近 5 个交易日跑赢基准越多。</p>
      {quadrants.map((desc, q) => <p key={q}><Chip q={q}/>　{desc}</p>)}
      <h3>轮动轨迹</h3>
      <p>空心圆是比较日的位置，箭头指向当前实心点。图中最多标出 6 个跨象限且位移最大的行业。切换对比 5 日、10 日或 20 日前，坐标计算周期不变。</p>
      <h3>逐日轨迹与缺失</h3>
      <p>逐日象限轨迹按每个交易日计算，缺少所需收盘价的日子留空，不填补，也不改变其他行业或指数的周期。折线与轨迹在缺失日断开。</p>
      <p>最近进入为当前象限连续区间的起始交易日，连续天数按交易日计，遇到缺失日断开。区间往返指所选对比周期内离开对比日象限后又回到该象限的次数。切换次数统计同区间内的象限变化。</p>
      <p>个别行业缺少当前或对比所需价格时，暂从对比和象限计数中剔除，可在图表上方查看缺失日期。当前与对比始终使用同一批可比较行业。</p>
      <h3>明细筛选</h3>
      <p>新进领先：比较日不在领先象限，当前在领先象限。持续领先：比较日至今每个交易日（含中间交易日）都在领先象限，中间任一交易日缺价即不满足。两种筛选作用于明细表和导出的 CSV。</p>
      <h3>计算方式</h3>
      <p>横轴 =（标的的 20 日价格比 ÷ 基准的 20 日价格比 − 1）× 100%。价格比为当日收盘价除以 20 个交易日前的收盘价。</p>
      <p>纵轴 = 标的的 5 日涨跌幅 − 基准的 5 日涨跌幅，单位为百分点。两个轴上等于零的点分别归入右侧和上方。位移按横纵坐标差的欧氏距离计算。</p>
      <p>指数卡片的虚线是 60 日收盘均线。偏离 =（收盘价 ÷ 60 日均价 − 1）× 100%。点击卡片可切换基准。</p>
      <h3>行业量价</h3>
      <p>成交额取同花顺 ETF 与行业指数批量日 K 的原始成交额（元），按交易日与收盘价对齐。ETF 的成交额为对应 ETF 自身成交额，不代表行业整体成交额；行业指数使用该指数的日线成交额。</p>
      <p>20 日额比 = 当日成交额 ÷ 此前 20 个交易日日均成交额（不含当日）。近 5 日成交额变化 =（含当日的近 5 个交易日合计 ÷ 此前 5 个交易日合计 − 1）× 100%。任一日缺数或分母 ≤ 0 时留空。</p>
      <p>{`量价信号（仅用截至当日的价格与成交额）：放量突破 = 20 日额比 ≥ ${Volume.expansionThreshold} 且收盘价高于此前 20 个交易日最高收盘价；缩量回调 = 20 日额比 ≤ ${Volume.contractionThreshold} 且收盘价低于前一交易日；量价背离 = 20 日额比 ≥ ${Volume.expansionThreshold} 且收跌，或 20 日额比 ≤ ${Volume.contractionThreshold} 且收涨。其余情况为空。`}</p>
      <p>旧缓存、腾讯日线与 CSV 不含成交额，相关字段留空，不填补；空值、负数与 NaN 视为缺失，零保留。</p>
      <details>
        <summary>查看观察池与代理 ETF</summary>
        <p>ETF 观察池中，每个行业用一只 ETF 近似代表。白酒采用酒类 ETF，持仓范围可能更广。不同主题成分可能重叠。</p>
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
  const trail = Rotation.trajectory(data, base, row.code, t);
  const isEtf = !data.sectorNames;
  const windowPoints = Array.from({length: 21}, (_, i) => trail.points[t - 20 + i] ?? null);
  const windowDates = Array.from({length: 21}, (_, i) => data.dates[t - 20 + i] ?? '');
  const values = windowPoints.map(p => p ? p.x : null);
  const m = Math.max(1, ...values.map(v => v === null ? 0 : Math.abs(v)));
  const mapY = (n: number) => 65 - n / m * 53;
  const mapX = (i: number) => 10 + i * 19.5;
  const polylines: string[] = [];
  let segment: [number, number][] = [];
  const flush = () => {
    if (!segment.length) return;
    if (segment.length === 1) {
      const [x, y] = segment[0];
      polylines.push(circle(x, y, 2.6, '#3365ee'));
    } else {
      polylines.push(`<polyline points="${segment.map(p => p.join(',')).join(' ')}" fill="none" stroke="#3365ee" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`);
    }
    segment = [];
  };
  windowPoints.forEach((p, i) => {
    if (p) segment.push([mapX(i), mapY(p.x)]);
    else flush();
  });
  flush();
  const earlierPoint = windowPoints[20 - span] ?? null;
  const nowPoint = windowPoints[20] ?? null;
  const drawn = polylines.join('') +
    (earlierPoint ? circle(mapX(20 - span), mapY(earlierPoint.x), 4, 'white', 'stroke="#3365ee" stroke-width="2"') : '') +
    (nowPoint ? circle(mapX(20), mapY(nowPoint.x), 4.5, '#3365ee') : '');
  const plotSvg = svg(410, 130, rect(0, 0, 410, 130, '#f7f9fd', 8) +
    line(6, 65, 404, 65, '#c4cfdf', 1, 'stroke-dasharray="4 4"') + drawn, 'class="detail-plot"');
  const hasGap = windowPoints.some(p => p === null);
  const strip = windowPoints.map((p, i) => {
    const date = windowDates[i];
    const marker = i === 20 - span ? '对比日' : i === 20 ? '当前' : '';
    const label = (p ? `${date} ${Rotation.groups[p.q]}` : `${date} 缺失`) + (marker ? `（${marker}）` : '');
    return (
      <span key={date || i} data-date={date} data-q={p ? p.q : 'missing'} title={label} aria-label={label}
        style={{
          flex: 1, minWidth: 0, height: 22, borderRadius: 4,
          background: p ? colors[p.q].dot : '#e7ecf4',
          border: p ? '1px solid transparent' : '1px dashed #c3cfe0',
          boxShadow: i === 20 ? '0 0 0 1.5px #172237' : i === 20 - span ? 'inset 0 -3px 0 #172237' : undefined
        }}/>
    );
  });
  const legend = Rotation.groups.map((name, q) => (
    <span key={q} style={{display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 10}}>
      <i style={{width: 8, height: 8, borderRadius: 2, background: colors[q].dot, display: 'inline-block'}}/>{name}
    </span>
  ));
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
      <div className="pair"><span>最近进入</span><b>{row.entered} · 连续 {row.streak} 个交易日</b></div>
      <div className="pair"><span>区间往返（{Rotation.periods[span]}）</span><b>{row.roundTrips} 次 · 切换 {row.switches} 次</b></div>
      <div className="pair"><span>当日成交额（{isEtf ? 'ETF 自身' : '行业指数'}）</span><b>{Volume.formatTurnover(row.turnover)}</b></div>
      <div className="pair"><span>20 日额比</span><b>{Volume.formatAmountRatio(row.amountRatio)}</b></div>
      <div className="pair"><span>近 5 日成交额变化</span><b>{Volume.formatAmountChange(row.amountChange)}</b></div>
      <div className="pair"><span>量价信号</span><b>{row.volumeSignal ?? Volume.emptyText}</b></div>
      <p className="note">
        {isEtf ? 'ETF 成交额独立标注：仅指该行业对应 ETF 自身的日成交额，不代表行业整体成交额。' : '成交额为同花顺行业指数日线的原始成交额。'}
        {data.turnovers ? '' : '当前数据未包含成交额，相关字段留空，不填补。'}
      </p>
      <h3>逐日象限轨迹</h3>
      <div style={{display: 'flex', gap: 2, margin: '8px 0 5px'}}>{strip}</div>
      <div style={{display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: 'var(--muted)'}}>
        <span>{windowDates[0]}</span>
        <span>{hasGap ? '灰色为缺失日，轨迹断开' : '下划线为对比日，描边为当前日'}</span>
        <span>{windowDates[20]}</span>
      </div>
      <div style={{fontSize: 12, color: 'var(--muted)', marginTop: 5}}>{legend}</div>
      <h3>近 20 个交易日的相对强度</h3>
      <div dangerouslySetInnerHTML={{__html: plotSvg}} />
      <p className="note">虚线为零线，空心点对应 {snap.earlier}。{row.code === 'sh512690' ? '白酒使用酒类 ETF 作为近似代表。' : ''}{source === 'demo' ? '当前为模拟序列。' : ''}{hasGap ? '缺失交易日使折线断开。' : ''}</p>
      <h3>量价指标口径</h3>
      <p className="note">成交额取同日日 K 的原始成交额（元）；空值、NaN、负数视为缺失并留空，零保留。{isEtf ? 'ETF 行只统计对应 ETF 自身的成交额，与行业整体成交额无关。' : '行业指数行统计该行业指数日线的成交额。'}</p>
      <p className="note">20 日额比 = 当日成交额 ÷ 此前 20 个交易日日均成交额（不含当日）；此前 20 日任一日缺数或日均 ≤ 0 时为空。</p>
      <p className="note">近 5 日成交额变化 =（含当日的近 5 个交易日合计 ÷ 此前 5 个交易日合计 − 1）× 100%；10 个交易日内任一日缺数或此前 5 日合计 ≤ 0 时为空。</p>
      <p className="note">{`量价信号只使用截至当日的收盘价与成交额：放量突破 = 20 日额比 ≥ ${Volume.expansionThreshold} 且收盘价高于此前 20 个交易日最高收盘价；缩量回调 = 20 日额比 ≤ ${Volume.contractionThreshold} 且收盘价低于前一交易日；量价背离 = 20 日额比 ≥ ${Volume.expansionThreshold} 且收盘价低于前一交易日（放量下跌），或 20 日额比 ≤ ${Volume.contractionThreshold} 且收盘价高于前一交易日（缩量上涨）。其余情况（含平盘、额比介于 ${Volume.contractionThreshold} 与 ${Volume.expansionThreshold} 之间、放量上涨但未突破）为空。`}</p>
    </>
  );
}

const sourceItems: [SourceKey, string, string, string][] = [
  ['fuyao', 'cloud', '同步同花顺日线', '同步 ETF 和基准指数，需服务端密钥'],
  ['tencent', 'cloud', '同步腾讯日线', '使用公开行情接口，可能受网络限制'],
  ['csv', 'file', '导入本地 CSV', '文件在浏览器内处理，无需上传'],
  ['demo', 'grid', '使用示例数据', '切换到 21 个模拟行业，保留行情缓存']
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
        <p>UTF-8 编码，表头为 date,code,close。日期格式 YYYY-MM-DD，代码如 000300.SH，ETF 建议使用前复权收盘价。需沪深300、至少一只行业 ETF，且至少有 41 个沪深300 交易日。个别日期缺价保留为空，不填补。观察池见指标说明。</p>
        <p><button className="inline" id="example" onClick={onExample}>下载模拟日线模板</button></p>
        <p>通过 pnpm start 或 pnpm dev 启动本地服务后即可同步。日线在服务端缓存 5 分钟，北京时间 15 点后重新取数。浏览器分开保存 ETF 和行业指数行情。同步失败时保留原数据。</p>
      </details>
    </>
  );
}
