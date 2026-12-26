// Start the API server and the Vite dev server together for local development.
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const children = [];

function run(args) {
  const child = spawn(process.execPath, args, {cwd: root, stdio: 'inherit'});
  children.push(child);
  child.on('exit', code => { if (code) process.exitCode = code; });
  return child;
}

console.log('开发模式：前端 http://127.0.0.1:5173/  ·  接口服务 http://127.0.0.1:4317/');
run(['--watch', 'server/index.ts']);
run([path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')]);

function stop() {
  for (const child of children) child.kill();
}
process.on('SIGINT', () => { stop(); process.exit(); });
process.on('SIGTERM', () => { stop(); process.exit(); });
