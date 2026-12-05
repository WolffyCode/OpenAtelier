import { spawn } from 'node:child_process';

/** 一个刚退出的进程的 pid：测「锁的主人已经不在了」用。 */
export function deadPid(): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', '']);
    child.once('exit', () => {
      if (child.pid === undefined) {
        reject(new Error('子进程没有 pid'));
        return;
      }
      resolve(child.pid);
    });
  });
}
