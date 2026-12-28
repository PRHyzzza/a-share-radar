// Vercel serverless entry: reuse the local Node server's API handlers.
// Static files in dist/ are served by Vercel directly; only /api/* lands here.
// The archive store goes to /tmp because the deployment filesystem is
// read-only; records there are best-effort and may not survive cold starts.
import {createServer} from '../server/index.ts';

export const config = {
  regions: ['hkg1'],
  maxDuration: 60
};

export default createServer(undefined, {storeDir: '/tmp/.jianwei'});

// 触发 Vercel 生产部署
