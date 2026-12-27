import {defineConfig, loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const devHost = '127.0.0.1';
const devPort = 5173;

export default defineConfig(({mode}) => {
  // Read PORT from .env so the dev proxy follows a customised server port.
  const env = loadEnv(mode, process.cwd(), '');
  const target = `http://127.0.0.1:${Number(env.PORT || 4317)}`;
  return {
    plugins: [react()],
    server: {
      fs: {deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.jianwei/**']},
      host: devHost,
      port: devPort,
      strictPort: true,
      proxy: {
        '/api': {
          target,
          changeOrigin: true,
          configure(proxy) {
            // The API server only accepts same-origin sync requests. Rewrite the
            // Origin header for requests that genuinely came from this Vite dev
            // server; anything else is forwarded untouched and gets a 403.
            proxy.on('proxyReq', (proxyReq, req) => {
              if (req.headers.origin === `http://${devHost}:${devPort}`) proxyReq.setHeader('origin', target);
            });
          },
        },
      },
    },
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(import.meta.dirname, 'index.html'),
          brief: path.resolve(import.meta.dirname, 'brief.html'),
          radar: path.resolve(import.meta.dirname, 'radar.html'),
          style: path.resolve(import.meta.dirname, 'style.html'),
          sentiment: path.resolve(import.meta.dirname, 'sentiment.html'),
        },
      },
    },
  };
});
