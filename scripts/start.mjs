// Build the frontend, then start the local server and open the browser.
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {cwd: root, stdio: 'inherit', shell: process.platform === 'win32'});
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(code) : reject(new Error(cmd + ' ' + args.join(' ') + ' 退出码 ' + code)));
  });
}

console.log('正在构建前端…');
try {
  await run(pnpm, ['run', 'build']);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const server = spawn(process.execPath, ['server/index.ts', '--open'], {cwd: root, stdio: 'inherit'});
server.on('exit', code => process.exit(code ?? 0));
