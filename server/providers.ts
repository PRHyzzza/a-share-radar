import * as R from '../src/shared/rotation.ts';
import type {MarketData, RawSeries} from '../src/shared/types.ts';

const DAY = 86400000;

export const shDate = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const ticker = (code: string) => code.slice(2) + '.' + code.slice(0, 2).toUpperCase();

export function windowAt(now: number): {start: number; end: number} {
  // Exclude an unfinished trading day (China time).
  const end = Math.floor((now + 8 * 3600000 - 15 * 3600000) / DAY) * DAY - 8 * 3600000;
  return {start: end - 310 * DAY, end: Math.min(end + DAY - 1, now)};
}

export type GetJson = (url: string, headers: Record<string, string>, signal: AbortSignal) => Promise<any>;

function limitError(body: any): Error {
  return Error(body?.message === 'daily_limited'
    ? '今日行情调用额度已用完，请明天再试。'
    : '行情请求已被限流，请稍后再试。');
}

function connectionError(error: any): Error {
  const code = error?.cause?.code || error?.code;
  if (error?.name === 'TimeoutError' || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code))
    return Error('行情请求超时，请检查网络及代理设置。');
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code))
    return Error('无法解析行情服务或代理的域名，请检查 DNS 和代理设置。');
  if (code === 'ECONNREFUSED')
    return Error('行情服务或代理拒绝连接，请检查代理是否启动、端口是否正确。');
  return Error('无法连接行情服务，请检查网络和代理设置。');
}

async function request(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<any> {
  const response = await fetch(url, {headers, signal, redirect: 'error'})
    .catch((error: unknown) => { throw connectionError(error); });
  if (response.status === 429) throw limitError(await response.json().catch(() => null));
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('行情服务请求失败（HTTP ' + response.status + '）。');
  }
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw Error('行情服务未返回有效的 JSON，请检查网络和代理设置。');
    throw connectionError(error);
  }
}

function normalize(rows: [string, number][], end: number): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [day, price] of rows) {
    if (!R.validDate(day) || !Number.isFinite(price) || price <= 0 || Object.hasOwn(result, day))
      throw Error('行情中有异常日期、重复记录或无效价格。');
    if (day <= shDate(end)) result[day] = price;
  }
  return result;
}

export async function fuyaoData(key: string, path: string, params: Record<string, string>, kind: string,
  signal: AbortSignal, get: GetJson = request): Promise<any> {
  if (!key) throw Error('未配置 FUYAO_API_KEY，请在项目目录的 .env 文件中填写后重启服务。');
  const query = new URLSearchParams(params).toString();
  const body = await get('https://fuyao.aicubes.cn/api/' + path + (query ? '?' + query : ''),
    {'X-api-key': key}, signal);
  if (!Number.isInteger(body?.code)) throw Error('同花顺' + kind + '响应格式异常。');
  if (body.code === 4001) throw limitError(body);
  if (body.code !== 0) {
    const reason: Record<number, string> = {
      1001: '缺少参数', 1002: '参数格式错误', 1003: '参数越界', 1004: '参数冲突',
      2001: '密钥无效，请检查 FUYAO_API_KEY', 2003: '缺少行情权限',
      3001: '未找到对应标的', 3002: '行情尚未就绪', 3004: '不支持该标的类型',
      5001: '服务内部错误', 5002: '上游服务超时', 5003: '上游数据暂不可用'
    };
    const error = Error('同花顺' + kind + '取数失败（' + body.code + '），' + (reason[body.code] || '请检查服务状态') + '。');
    (error as Error & {fuyaoCode?: number}).fuyaoCode = body.code;
    throw error;
  }
  return body.data;
}

export async function fuyao(key: string, get: GetJson = request, now: number = Date.now()): Promise<MarketData> {
  if (!key) throw Error('未配置 FUYAO_API_KEY，请在项目目录的 .env 文件中填写后重启服务。');
  const series: RawSeries = {}, {start, end} = windowAt(now);
  const signal = AbortSignal.timeout(25000);
  const groups: [string, string[]][] = [
    ['a-share-index/prices', Object.keys(R.indices)],
    ['fund/market', Object.keys(R.sectors)]
  ];
  for (const [path, codes] of groups) {
    for (let offset = 0; offset < codes.length; offset += 10) {
      const batch = codes.slice(offset, offset + 10);
      const params = new URLSearchParams({interval: '1d', start: String(start), end: String(end), thscodes: batch.map(ticker).join(',')});
      const kind = path === 'fund/market' ? 'ETF' : '指数';
      const result = await fuyaoData(key, path + '/historical-batch', Object.fromEntries(params), kind, signal, get);
      if (!Array.isArray(result?.item) || (result.interval !== undefined && result.interval !== '1d'))
        throw Error('同花顺' + kind + '日线格式异常。');
      for (const code of batch) {
        const group = result.item.find((g: any) => g?.thscode === ticker(code));
        if (!Array.isArray(group?.item) || !group.item.length)
          throw Error(R.names[code] + '（' + ticker(code) + '）缺少日线，未替换当前数据。');
        series[code] = normalize(group.item.map((bar: any) => {
          if (!Number.isSafeInteger(bar?.date_ms) || bar.date_ms < start || bar.date_ms > end)
            throw Error('日线时间无效或超出请求范围。');
          return [shDate(bar.date_ms), bar.close_price] as [string, number];
        }), end);
      }
    }
  }
  return R.align(series);
}

export async function tencent(get: GetJson = request, now: number = Date.now()): Promise<MarketData> {
  const series: RawSeries = {}, queue = [...R.symbols], {end} = windowAt(now);
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(24000)]);
  async function worker() {
    while (queue.length && !signal.aborted) {
      const c = queue.shift()!;
      const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + c + ',day,,,210,qfq';
      const body = await get(url, {'Accept': 'application/json'}, signal);
      const group = body.data?.[c];
      const rows = group?.qfqday?.length ? group.qfqday : group?.day;
      if (!rows?.length) throw Error(R.names[c] + ' 暂无日线，未替换当前数据。');
      series[c] = normalize(rows.map((r: any[]) => [r[0], Number(r[2])]), end);
    }
  }
  try { await Promise.all(Array.from({length: 4}, worker)); }
  finally { controller.abort(); }
  return R.align(series);
}
