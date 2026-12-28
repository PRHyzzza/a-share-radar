import {StrictMode, type ReactElement} from 'react';
import {createRoot} from 'react-dom/client';
import {loadAccess} from './lib/access.ts';

export async function mount(page: ReactElement) {
  const root = createRoot(document.getElementById('root')!);
  try {
    await loadAccess();
    root.render(<StrictMode>{page}</StrictMode>);
  } catch {
    root.render(<main className="wrap"><section className="card">
      <h2>暂时无法确认站点模式</h2>
      <p>请检查服务是否已启动，以及访问地址是否与站点配置一致。</p>
      <button className="primary" onClick={()=>location.reload()}>重新连接</button>
    </section></main>);
  }
}
