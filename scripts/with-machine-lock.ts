/**
 * 拿到这台机器上重测试的锁（scripts/lib/machine-lock.ts）再跑后面的命令，跑完释放：
 * `node scripts/with-machine-lock.ts playwright test`。别的 worktree 正在跑全量测试时按先来后到排队；
 * 只跑一部分（参数里带了文件或目录）的拿轻锁。
 */
import { spawn } from 'node:child_process';
import { describeQueue, holdMachineLock, lockPathFor } from './lib/machine-lock.ts';

// argv 的前两项是 node 和这个脚本的路径
const ARGUMENTS_START = 2;
const [command, ...args] = process.argv.slice(ARGUMENTS_START);
if (command === undefined) {
  console.error('用法：node scripts/with-machine-lock.ts <命令> [参数...]');
  process.exit(1);
}
// 只跑一部分（带了文件或目录）的拿轻锁，不挡门槛（需求 0099）
const release = await holdMachineLock({
  label: [command, ...args].join(' '),
  lockPath: lockPathFor(args, process.cwd()),
  onWait: (queue) => console.log(describeQueue(queue)),
});
const child = spawn(command, args, { stdio: 'inherit' });
// Ctrl+C 交给子进程自己收尾，它退出后这里再释放锁
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => child.kill(signal));
}
child.on('close', (exitCode, signal) => {
  release();
  process.exit(exitCode ?? (signal === null ? 0 : 1));
});
