import {apiHeaders} from '../../lib/access.ts';
import {useEffect, useState} from 'react';

type Reply<T> = {status: 'ready'; payload: T} | {status: 'error'; message: string};

/** Fetch only expanded live panels. Never show a reply for another day or revision. */
export function usePanel<T>(open: boolean, demo: boolean, url: string, revision: number | undefined,
  parse: (body: unknown, date: string) => T | null, date = '') {
  const [attempt, setAttempt] = useState(0);
  const [reply, setReply] = useState<{key: string; result: Reply<T>}>();
  const key = [url, date, revision, attempt, demo].join('|');
  const settled = reply?.key === key;
  useEffect(() => {
    if (!open || demo || settled) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    let active = true;
    async function fetchPanel() {
      try {
        const response = await fetch(url + (date ? '?date=' + encodeURIComponent(date) : ''), {
          method: 'POST', headers: apiHeaders(), signal: controller.signal
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw Error(typeof body?.error === 'string' ? body.error : '行情请求失败。');
        const payload = parse(body, date);
        if (!payload) throw Error('行情数据格式异常。');
        if (active) setReply({key, result: {status: 'ready', payload}});
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error ? error.message : '';
        setReply({key, result: {status: 'error', message: controller.signal.aborted ? '行情请求超时。'
          : /^[一-鿿]/.test(message) ? message : '无法访问行情服务，请检查本地服务。'}});
      } finally { clearTimeout(timer); }
    }
    void fetchPanel();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [date, demo, key, open, parse, settled, url]);
  return {key, load: settled ? reply.result : {status: 'loading' as const}, retry: () => setAttempt(n => n + 1)};
}
