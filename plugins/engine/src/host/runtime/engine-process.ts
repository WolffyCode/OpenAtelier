/**
 * 一次引擎进程：起 supervisor、看它退出、停掉它和它下面的整棵树。
 * supervisor 起在自己的进程组里，标准输出和标准错误只写进引擎目录里的日志文件，不进 host 的日志。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  descendantsOf,
  isProcessAlive,
  isProcessGroupAlive,
  listProcesses,
  sendSignal,
} from './process-tree.ts';

/** 起引擎进程要的东西。 */
export interface EngineProcessSpec {
  readonly supervisorEntrypoint: string;
  readonly engineHome: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly outputLogPath: string;
}

/** 引擎进程是怎么退出的。 */
export interface EngineExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

// supervisor 收到 SIGTERM 后最多给 daemon 10 秒收尾（引擎源码 packages/server/scripts/supervisor.ts 的
// WORKER_TERMINATION_GRACE_MS），再多等几秒给它自己清理
const GRACEFUL_STOP_TIMEOUT_MS = 15_000;
// supervisor 退了以后进程组里还剩下的（孤儿），先请它们退，等这么久还在就强杀
const LEFTOVER_GRACE_MS = 2_000;
const LEFTOVER_POLL_MS = 100;
const OUTPUT_LOG_MODE = 0o600;

function describeExit(exit: EngineExit): string {
  return exit.signal === null ? `退出码 ${exit.code}` : `信号 ${exit.signal}`;
}

/** 正在跑的一次引擎进程。 */
export class EngineProcess {
  readonly pid: number;
  readonly exited: Promise<EngineExit>;
  #exit: EngineExit | undefined;

  private constructor(child: ChildProcess, pid: number) {
    this.pid = pid;
    this.exited = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        this.#exit = { code, signal };
        resolve(this.#exit);
      });
    });
  }

  /** 起 supervisor。 */
  static spawn(spec: EngineProcessSpec): EngineProcess {
    const output = openSync(spec.outputLogPath, 'a', OUTPUT_LOG_MODE);
    try {
      const child = spawn(process.execPath, [spec.supervisorEntrypoint], {
        cwd: spec.engineHome,
        env: spec.environment,
        detached: true,
        stdio: ['ignore', output, output],
      });
      if (child.pid === undefined) {
        throw new Error('引擎进程没起来：拿不到进程号');
      }
      // 不让 host 的事件循环等它：host 退出时由 host 负责先停引擎
      child.unref();
      return new EngineProcess(child, child.pid);
    } finally {
      closeSync(output);
    }
  }

  get hasExited(): boolean {
    return this.#exit !== undefined;
  }

  /** 退出情况的说明，没退出时是空字符串。 */
  get exitDescription(): string {
    return this.#exit === undefined ? '' : describeExit(this.#exit);
  }

  /** 正常停：给 supervisor 发 SIGTERM，等它收尾；超时就按进程组强杀。最后清掉整棵树里剩下的。 */
  async stop(): Promise<void> {
    const tree = await this.#snapshotTree();
    if (!this.hasExited) {
      sendSignal(this.pid, 'SIGTERM');
      await Promise.race([this.exited, sleep(GRACEFUL_STOP_TIMEOUT_MS)]);
    }
    await this.#clearLeftovers(tree);
  }

  /** 马上强杀整棵树：崩溃后收拾残局用。 */
  async kill(): Promise<void> {
    const tree = await this.#snapshotTree();
    sendSignal(-this.pid, 'SIGKILL');
    await this.#clearLeftovers(tree);
  }

  async #snapshotTree(): Promise<number[]> {
    const processes = await listProcesses();
    return descendantsOf(processes, this.pid).map((entry) => entry.pid);
  }

  // 进程组里剩下的、以及之前记下的子孙里还活着的（可能换了进程组），先 SIGTERM，等一会儿再 SIGKILL
  async #clearLeftovers(tree: readonly number[]): Promise<void> {
    const isAnythingLeft = (): boolean =>
      isProcessGroupAlive(this.pid) || tree.some((pid) => isProcessAlive(pid));
    if (!isAnythingLeft()) {
      await this.exited;
      return;
    }
    sendSignal(-this.pid, 'SIGTERM');
    tree.forEach((pid) => sendSignal(pid, 'SIGTERM'));
    const deadline = Date.now() + LEFTOVER_GRACE_MS;
    while (isAnythingLeft() && Date.now() < deadline) {
      await sleep(LEFTOVER_POLL_MS);
    }
    sendSignal(-this.pid, 'SIGKILL');
    tree.forEach((pid) => sendSignal(pid, 'SIGKILL'));
    await this.exited;
  }
}
