import type {AccessStatus, KeyChange} from '../shared/access.ts';

export let access: AccessStatus = {mode:'local'};
export function apiHeaders(): Record<string,string> {
  const headers: Record<string,string> = {'X-Market-Action':'sync'};
  if (access.mode === 'public' && access.scope) headers['X-Jianwei-Scope'] = access.scope;
  return headers;
}
export function browserKey(key:string) {
  return access.mode === 'public' ? 'jianwei.web.' + (access.scope || 'guest') + '.' + key : key;
}

async function post(action:string, body?:KeyChange): Promise<AccessStatus> {
  const response = await fetch('/api/access' + action, {
    method:'POST', headers:{...apiHeaders(),'Content-Type':'application/json'},
    redirect:'error', credentials:'same-origin', signal: AbortSignal.timeout(15000),
    body:body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (!response.ok) throw Error(data?.error || '无法更新设置。');
  if (data?.mode !== 'public' && data?.mode !== 'local') throw Error('无法确认站点模式。');
  return data;
}

export async function loadAccess() {
  access = await post('');
  if (access.mode === 'local') return;
  if ('BroadcastChannel' in window) {
    const channel = new BroadcastChannel('jianwei.access');
    channel.onmessage = () => location.reload();
  }
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  if (access.expires) {
    const deadline = access.expires;
    window.setTimeout(() => location.reload(), Math.max(60000, deadline - Date.now() + 1000));
  }
}

// Credentials are sent only in this same-origin POST body, never in URLs or storage.
export async function changeAccess(change:KeyChange | 'exit') {
  if (access.mode !== 'public') throw Error('仅公网模式允许更新个人密钥。');
  if (change === 'exit') {
    await post('/exit');
    for (const kind of ['localStorage','sessionStorage'] as const) {
      try {
        const store = window[kind];
        for (const key of Object.keys(store)) if (key.startsWith(browserKey(''))) store.removeItem(key);
      } catch { /* storage may be unavailable */ }
    }
  } else await post('/save',change);
  if ('BroadcastChannel' in window) {
    const channel = new BroadcastChannel('jianwei.access');
    channel.postMessage('refresh');
    channel.close();
  }
  location.reload();
}
