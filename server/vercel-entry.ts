// Vercel serverless entry: reuse the local Node server's API handlers.
// Static files in dist/ are served by Vercel directly; only /api/* lands here.
// The archive store goes to /tmp because the deployment filesystem is
// read-only; records there are best-effort and may not survive cold starts.
import type {IncomingMessage, ServerResponse} from 'node:http';
import {createServer} from './index.ts';

export const config = {
  regions: ['hkg1'],
  maxDuration: 60
};

const server = createServer(undefined, {storeDir: '/tmp/.jianwei'});

export default function handler(req: IncomingMessage, res: ServerResponse) {
  // Vercel's catch-all route injects the matched segments as ?path=...;
  // the local server validates query params strictly, so strip it.
  const url = new URL(req.url ?? '/', 'http://localhost');
  const keep = new Set(['date', 'kind', 'codes', 'id', 'model', 'again']);
  for (const key of [...url.searchParams.keys()]) if (!keep.has(key)) url.searchParams.delete(key);
  req.url = url.pathname + (url.searchParams.size ? '?' + url.searchParams.toString() : '');
  server.emit('request', req, res);
}
