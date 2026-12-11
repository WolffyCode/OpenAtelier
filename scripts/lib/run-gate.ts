import { spawn } from 'node:child_process';
import type { Gate } from './gate-plan.ts';
import { environmentWithout, GIT_LOCATION_VARIABLES } from './git-environment.ts';

/** 一项检查跑完的结果：过没过，和它的全部输出。 */
export interface GateResult {
  readonly gate: Gate;
  readonly isPassed: boolean;
  readonly output: string;
}

/**
 * 起一项检查（`pnpm <命令>`），等它跑完。各项检查和测试都从这里起，所以在这一处拿掉合并钩子带的 GIT_DIR、GIT_INDEX_FILE：
 * 测试在临时仓库里起 git 时就改不到真实仓库（2026-12-10 出过事），检查自己要用的 git 照工作目录找到的还是同一个仓库、
 * 同一份索引。环境在起的那一刻取：拿到机器锁以后环境里才有锁的记号，子进程靠它认出「已经在重测试里」，不会自己等自己。
 */
export function runGate(gate: Gate): Promise<GateResult> {
  return new Promise((resolve) => {
    const child = spawn('pnpm', gate.command, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: environmentWithout(GIT_LOCATION_VARIABLES),
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('close', (exitCode) => {
      resolve({ gate, isPassed: exitCode === 0, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}
