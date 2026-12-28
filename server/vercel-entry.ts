// Vercel serverless entry: reuse the local Node server's API handlers.
// Static files in dist/ are served by Vercel directly; only /api/* lands here.
// Vercel's api/[...path].js only matches one segment, so the same bundle is
// also committed under api/<namespace>/[...path].js for nested routes such
// as /api/radar/metrics and /api/brief/index. The build only refreshes the
// top-level copy (copying during build breaks the deployment), so after
// syncing master, re-bundle and commit every nested copy by hand.
// The archive store goes to /tmp because the deployment filesystem is
// read-only; records there are best-effort and may not survive cold starts.
// Redeploy trigger: pick up SESSION_SECRET for stateless visitor sessions.
import type {IncomingMessage, ServerResponse} from 'node:http';
import type {createServer} from './index.ts';

export const config = {
  regions: ['hkg1'],
  maxDuration: 60
};

// Load lazily so a configuration error (e.g. a malformed DEPLOY_MODE /
// PUBLIC_ORIGIN environment variable) surfaces as a readable JSON error
// instead of crashing the whole function at import time. The config error
// messages name the setting to fix and never contain secret values.
let serverPromise: Promise<ReturnType<typeof createServer>> | undefined;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  let server: ReturnType<typeof createServer>;
  try {
    serverPromise ??= import('./index.ts')
      .then(m => m.createServer(undefined, {storeDir: '/tmp/.jianwei'}));
    server = await serverPromise;
  } catch (error) {
    serverPromise = undefined;
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({error: '服务配置错误：' +
      (error instanceof Error ? error.message : String(error))}));
    return;
  }
  // Vercel's catch-all route injects the matched segments as ?path=...;
  // the local server validates query params strictly, so strip it.
  const url = new URL(req.url ?? '/', 'http://localhost');
  const keep = new Set(['date', 'kind', 'codes', 'code', 'id', 'model', 'again']);
  for (const key of [...url.searchParams.keys()]) if (!keep.has(key)) url.searchParams.delete(key);
  req.url = url.pathname + (url.searchParams.size ? '?' + url.searchParams.toString() : '');
  server.emit('request', req, res);
}
