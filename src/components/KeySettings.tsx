import {useEffect, useRef, useState, type FormEvent} from 'react';
import {defaultModel, type KeyChange, type PublicStatus} from '../shared/access.ts';
import {Icon} from './Icon.tsx';
import '../styles/key-settings.css';

type Props = {
  status: PublicStatus;
  onClose: () => void;
  onSave: (change: KeyChange) => Promise<void>;
  onExit: () => Promise<void>;
};

export function KeySettings({status, onClose, onSave, onExit}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [market, setMarket] = useState('');
  const [ai, setAi] = useState('');
  const [base, setBase] = useState(status.base);
  const [model, setModel] = useState(status.model);
  const [removeMarket, setRemoveMarket] = useState(false);
  const [removeAi, setRemoveAi] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [exit, setExit] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const changedBase = base !== status.base;
  const editAi = !!ai.trim() || (status.ai && model.trim() !== status.model) || changedBase;
  const changed = !!market.trim() || removeMarket || removeAi || editAi;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    const patch: KeyChange = {};
    if (!exit) {
      if (!changed) return;
      if (removeMarket) patch.marketKey = null;
      else if (market.trim()) patch.marketKey = market.trim();
      if (removeAi) patch.aiKey = null;
      else if (editAi) {
        if ((changedBase || !status.ai) && !ai.trim()) return setError('请为所选 API 地址重新填写 AI 密钥。');
        if (!model.trim()) return setError('请填写模型名称。');
        if (ai.trim()) patch.aiKey = ai.trim();
        patch.base = base;
        patch.model = model.trim();
      }
    }
    setPending(true);
    setError('');
    try {
      if (exit) await onExit();
      else await onSave(patch);
    } catch (err) {
      setError(err instanceof Error && /^[一-鿿]/.test(err.message) ? err.message : '连接失败，请重试。');
      setPending(false);
    }
  }
  function keyField(kind:'market'|'ai') {
    const isAi = kind === 'ai', configured = status[kind];
    const remove = isAi ? removeAi : removeMarket, setRemove = isAi ? setRemoveAi : setRemoveMarket;
    const value = isAi ? ai : market, setValue = isAi ? setAi : setMarket;
    const label = isAi ? 'AI API Key' : '同花顺 API Key';
    return <div className="ks-field">
      <div className="ks-row">
        <label htmlFor={'ks-'+kind}>{label}</label>
        <small className={configured && !remove ? 'ks-ready' : ''}>{remove ? '待移除' : configured ? '已配置' : '未配置'}</small>
        {configured && <button type="button" onClick={() => {
          setValue(''); setRemove(!remove); setError('');
          if (isAi) { setBase(status.base); setModel(status.model); }
        }}>{remove ? '撤销' : '移除'}</button>}
      </div>
      <input id={'ks-'+kind} type="password" maxLength={2048} autoComplete="off" spellCheck={false}
        value={value} onChange={e => setValue(e.target.value)} disabled={remove}
        placeholder={remove ? '保存后移除' : configured && !(isAi && changedBase) ? '留空保留原密钥' : '填写你自己的密钥'}/>
    </div>;
  }
  return <dialog className="ks" aria-labelledby="ks-title" ref={dialog} onCancel={e=>{
    e.preventDefault(); if (!pending) onClose();
  }}>
    <div className="ks-row ks-head">
      <h2 id="ks-title">{exit ? '退出此设备？' : '密钥设置'}</h2>
      <button disabled={pending} type="button" aria-label="关闭密钥设置" onClick={onClose}><Icon name="close"/></button>
    </div>
    <form onSubmit={submit} autoComplete="off">
      {exit ? <p>将移除两个密钥，并断开此浏览器与个人存档的关联。退出后无法再访问原有快照和报告，服务器仍保留存档文件。</p> :
        <fieldset disabled={pending}>
          <p>行情和 AI 分别使用你的额度，可单独配置。密钥经本站转发，仅在服务端内存中保留，最长 8 小时。请只在可信站点填写。</p>
          {keyField('market')}
          <div className="ks-model">
            <label>AI API 地址
              <select value={base} disabled={removeAi} onChange={e=>{
                const next=e.target.value;
                setBase(next); setAi(''); setError('');
                setModel(next === status.base ? status.model : defaultModel(next));
              }}>
                {status.bases.map(url=><option key={url}>{url}</option>)}
              </select>
            </label>
            <label>模型名称
              <input value={model} maxLength={120} disabled={removeAi} autoComplete="off"
                placeholder="填写服务商的模型 ID" onChange={e=>setModel(e.target.value)}/>
            </label>
          </div>
          {keyField('ai')}
          {changedBase && <p>地址已切换，请填写新服务的密钥。原密钥不会转发。</p>}
          <p>个人存档保存在服务器，绑定当前浏览器。共用设备请在使用后退出。保存将刷新本页，自动同步的页面会请求行情。</p>
          {status.expires && <p>本次密钥有效至 {new Date(status.expires).toLocaleString('zh-CN')}。</p>}
        </fieldset>}
      {error && <div role="alert">{error}</div>}
      <div className="ks-row ks-foot">
        {status.scope && <button type="button" disabled={pending} onClick={()=>{setExit(!exit);setError('');}}>
          {exit ? '取消' : '退出此设备'}</button>}
        <button className="primary" disabled={pending || (!exit && !changed)} type="submit">
          {pending ? '处理中…' : exit ? '确认退出' : '保存设置'}
        </button>
      </div>
    </form>
  </dialog>;
}
