/**
 * 一次引擎进程：起 supervisor、看它退出、停掉它和它下面的整棵树。
 * supervisor 起在自己的进程组里，标准输出和标准错误只写进引擎目录里的日志文件，不进 host 的日志。
 * 清理时认三种：停之前记下的子孙、supervisor 的进程组、这个引擎数据目录上的进程（{@link processesOfEngine}）。
 * 最后一种管的是 supervisor 已经崩了的情况：进程树和进程组都找不到成了孤儿的进程。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { ENGINE_HOME_VARIABLE } from './engine-environment.ts';
import {
  descendantsOf,
  isProcessAlive,
  isProcessGroupAlive,
  listProcesses,
  processesRunningIn,
  processesWithEnvironment,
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

// supervisor 收到 SIGTERM 后给 daemon 这么久收尾。引擎自己给的是 10 秒（引擎源码
// packages/server/scripts/supervisor.ts 的 WORKER_TERMINATION_GRACE_MS），我们等不了那么久：停引擎是
// host 停插件的一步，host 超时会先宣布退出、把引擎留成孤儿接着写数据目录（见 ENGINE_STOP_BUDGET_MS）。
// 正常停只要几百毫秒，超时是真卡住了，这时强杀整棵树比留孤儿好
const GRACEFUL_STOP_TIMEOUT_MS = 6_000;
// supervisor 退了以后进程组里还剩下的（孤儿），先请它们退，等这么久还在就强杀
const LEFTOVER_GRACE_MS = 2_000;

/**
 * 停一次引擎最坏要多久。host 停插件的超时（sdk 的 `HOST_STOP_TIMEOUT_MS`）必须比它大，不然 host 会在引擎还没停完时
 * 宣布退出，引擎成了孤儿、接着往数据目录里写（`engine-process.test.ts` 守着这个关系）。
 */
export const ENGINE_STOP_BUDGET_MS = GRACEFUL_STOP_TIMEOUT_MS + LEFTOVER_GRACE_MS;
const LEFTOVER_POLL_MS = 100;
const OUTPUT_LOG_MODE = 0o600;

function describeExit(exit: EngineExit): string {
  return exit.signal === null ? `退出码 ${exit.code}` : `信号 ${exit.signal}`;
}

/**
 * 这个引擎数据目录上的进程。认两种，都要整个相等，不是前缀（用户自己那个引擎在 ~/.paseo，一定不能碰到）：
 * - 环境变量里的引擎数据目录是它：CLI、终端这些子孙。实测 codex 换了进程组，它起的 git 在引擎崩了以后成了
 *   孤儿，只有继承来的这个变量还在；
 * - 工作目录是它、跑的是起引擎用的那个程序：supervisor 和 daemon。它们改了进程标题，macOS 上读不到环境变量
 *   （2026-12-07 调试客户端就这样留下了孤儿引擎，新 host 连上去密码对不上，一直不可用）。
 */
export async function processesOfEngine(engineHome: string): Promise<number[]> {
  const [byEnvironment, byDirectory] = await Promise.all([
    processesWithEnvironment(ENGINE_HOME_VARIABLE, engineHome),
    processesRunningIn(engineHome, process.execPath),
  ]);
  return [...new Set([...byEnvironment, ...byDirectory])];
}

/**
 * 清掉上一个 host 留在这个引擎数据目录上的进程。上一个 host 被强杀（崩了、被 kill）时，它起的引擎没人收，会一直
 * 留在这里占着 socket：同一个数据目录同时只有一个 host（`host.lock` 保证），所以找到的一定是遗留的，起自己的
 * 引擎之前清掉。
 */
export async function clearEnginesUnder(engineHome: string): Promise<void> {
  const leftovers = await processesOfEngine(engineHome);
  if (leftovers.length === 0) {
    return;
  }
  leftovers.forEach((pid) => sendSignal(pid, 'SIGTERM'));
  const deadline = Date.now() + LEFTOVER_GRACE_MS;
  while (leftovers.some((pid) => isProcessAlive(pid)) && Date.now() < deadline) {
    await sleep(LEFTOVER_POLL_MS);
  }
  leftovers.forEach((pid) => sendSignal(pid, 'SIGKILL'));
}

/** 正在跑的一次引擎进程。 */
export class EngineProcess {
  readonly pid: number;
  readonly exited: Promise<EngineExit>;
  readonly #engineHome: string;
  #exit: EngineExit | undefined;

  private constructor(child: ChildProcess, spec: { pid: number; engineHome: string }) {
    this.pid = spec.pid;
    this.#engineHome = spec.engineHome;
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
      return new EngineProcess(child, { pid: child.pid, engineHome: spec.engineHome });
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

  /**
   * 停：supervisor 还在就给它 SIGTERM，等它收尾——它起 worker 用的是 detached，worker 换了自己的进程组，
   * 只有它知道 worker 的进程号，所以这一步不能跳过（直接按进程组强杀只杀到 supervisor，worker 成孤儿）。
   * 超时才按进程组强杀。最后清掉整棵树里剩下的；supervisor 已经崩了的话就只做这一步。
   */
  async stop(): Promise<void> {
    const tree = await this.#snapshotTree();
    if (!this.hasExited) {
      sendSignal(this.pid, 'SIGTERM');
      await Promise.race([this.exited, sleep(GRACEFUL_STOP_TIMEOUT_MS)]);
    }
    await this.#clearLeftovers(tree);
  }

  async #snapshotTree(): Promise<number[]> {
    const processes = await listProcesses();
    return descendantsOf(processes, this.pid).map((entry) => entry.pid);
  }

  // 进程组里剩下的，加上还活着的子孙和孤儿（可能换了进程组），先 SIGTERM，等一会儿再 SIGKILL
  async #clearLeftovers(tree: readonly number[]): Promise<void> {
    const orphans = await processesOfEngine(this.#engineHome);
    const members = [...new Set([...tree, ...orphans])];
    const isAnythingLeft = (): boolean =>
      isProcessGroupAlive(this.pid) || members.some((pid) => isProcessAlive(pid));
    if (!isAnythingLeft()) {
      await this.exited;
      return;
    }
    sendSignal(-this.pid, 'SIGTERM');
    members.forEach((pid) => sendSignal(pid, 'SIGTERM'));
    const deadline = Date.now() + LEFTOVER_GRACE_MS;
    while (isAnythingLeft() && Date.now() < deadline) {
      await sleep(LEFTOVER_POLL_MS);
    }
    sendSignal(-this.pid, 'SIGKILL');
    members.forEach((pid) => sendSignal(pid, 'SIGKILL'));
    await this.exited;
  }
}
