import {useEffect, useRef, useState} from 'react';

/** One initial refresh, even when React replays mount effects in development. */
export function useMarketLoad<T>(fetchLatest: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [revision, setRevision] = useState(0);
  const running = useRef(false);
  const started = useRef(false);
  function replace(next: T) {
    setData(next);
    setError('');
    setRevision(n => n + 1);
  }
  async function refresh() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try { replace(await fetchLatest()); }
    catch (e) { setError(e instanceof Error && /^[一-鿿]/.test(e.message) ? e.message : '无法读取数据，请检查本地服务。'); }
    finally { running.current = false; setBusy(false); }
  }
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void refresh();
    }
  }, []);
  return {data, error, busy, revision, refresh, replace};
}
