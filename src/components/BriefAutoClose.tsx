import type {AutoCloseStatus} from '../shared/brief.ts';
import {stamp} from './BriefEvents.tsx';

interface Props {
  state: AutoCloseStatus;
  busy: boolean;
  onChange: (enabled?: boolean) => void;
  onOpen: (id:string) => void;
}

export function BriefAutoClose({state, busy, onChange, onOpen}: Props) {
  const {enabled, available, running, next, limit, last} = state;
  const status = !enabled ? (running ? '已关闭 · 当前任务仍在执行' : '已关闭') : !available ? '缺少行情密钥' : running ? '正在归档' :
    next ? '已开启 · 今日 ' + stamp(next).slice(11,16) : '已开启';
  return <details className="card bf-auto">
    <summary>自动收盘归档<span className={enabled && available ? 'bf-enabled' : ''}>{status}</span></summary>
    <p>仅本机服务运行时生效。北京时间 15:05 开始，23:55 前启动或开启可补采当天。已有原快照会跳过，不跨日追补，不调用模型。</p>
    <p>每日最多 {limit} 次同花顺请求，含交易日历、分页和重试。失败后至少间隔 10 分钟，全天最多尝试 3 次。关闭后不再启动新任务。</p>
    {!available && <p>请先在本机配置同花顺密钥并重启服务。</p>}
    {last && <p>最近任务 · {stamp(last.updated)} · 第 {last.attempts} 次 · {last.phase === 'running' ? '已预留' : '计入'} {last.used} 次请求　{last.note}</p>}
    <div className="bf-actions">
      <button className="bf-toggle" disabled={busy || (!enabled && !available)} onClick={()=>onChange(!enabled)}>
        {enabled ? '关闭自动归档' : '开启自动归档'}</button>
      <button className="inline" disabled={busy} onClick={()=>onChange()}>刷新归档状态</button>
      {last?.snapshotId && <button className="inline" disabled={busy} onClick={()=>onOpen(last.snapshotId!)}>查看归档快照</button>}
    </div>
  </details>;
}
