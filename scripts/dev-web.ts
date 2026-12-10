/**
 * `pnpm dev:web`：拉起或接上本机的开发 host（`~/.openatelier-dev`，给了 `OPENATELIER_HOME` 就用它），把地址和凭据经
 * `VITE_OPENATELIER_LOCAL_HOST` 交给 Vite 的开发服务器，浏览器里打开的开发页面直接连上（需求 0037）。
 * 跟没打包的 Mac 客户端用同一个数据目录、同一个启动器：谁先起谁拉起，后来的接上。Vite 退出时停掉自己拉起的 host。
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_ENTRY, LocalHost } from '@openatelier/host/launcher';
import { appVersionOf } from './release/versions.ts';

const DEV_HOST_HOME_NAME = '.openatelier-dev';
const REPOSITORY = fileURLToPath(new URL('..', import.meta.url));
// argv 的前两项是 node 和这个脚本的路径，后面的原样交给 vite
const ARGUMENTS_START = 2;

const home = process.env.OPENATELIER_HOME ?? join(homedir(), DEV_HOST_HOME_NAME);
// 页面和 host 用同一个版本号：算一次，host 经启动器拿、Vite 经环境变量拿
const appVersion = appVersionOf(REPOSITORY);
const localHost = new LocalHost({
  home,
  appVersion,
  command: { executable: process.execPath, args: [HOST_ENTRY], env: process.env },
  log: (message) => console.log(`[host] ${message}`),
});
const endpoint = await localHost.start();
console.log(`本机开发 host：${endpoint.address}（数据目录 ${home}）`);
const vite = spawn(
  'pnpm',
  ['--filter', '@openatelier/web', 'run', 'dev', ...process.argv.slice(ARGUMENTS_START)],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_OPENATELIER_LOCAL_HOST: JSON.stringify(endpoint),
      OPENATELIER_APP_VERSION: appVersion,
    },
  },
);
// Ctrl+C 交给 vite 自己收尾，它退出后这里再停 host
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => vite.kill(signal));
}
vite.on('close', (exitCode) => {
  void localHost.stop().then(() => process.exit(exitCode ?? 0));
});
