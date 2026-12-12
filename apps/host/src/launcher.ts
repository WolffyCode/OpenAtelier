// 拉起、接回、守护本机的 host：Mac 客户端的主进程和开发脚本（pnpm dev:web）共用（需求 0037）。
// 凭据由这里生成，一次会话一份；重新拉起时端口、凭据都不变，页面手里的地址照常重连就回来了。
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isSameRelease } from './app-version.ts';
import { isPidRunning } from './host-lock.ts';
import { parseLaunchLine, type LaunchLine, type RunningLine } from './launch-lines.ts';
import {
  type AppInstallResult,
  type AppUpdateContext,
  type InstallConfirmation,
  installConfirmationSchema,
  type PluginHoldAnswer,
  pluginHoldReplySchema,
  uiSuspectReplySchema,
  type UiSuspectRequest,
} from '@openatelier/protocol';
import {
  SAFE_MODE_ON,
  SAFE_MODE_VARIABLE,
  SEEDS_DIRECTORY_VARIABLE,
  UPDATE_CONTEXT_VARIABLE,
  UPDATE_PROXY_VARIABLE,
} from './environment.ts';
import {
  CONFIRM_INSTALL_PATH,
  INSTALL_RESULT_PATH,
  PLUGIN_HOLD_PATH,
  PLUGIN_RELEASE_PATH,
  shellSocketPathOf,
  UI_SUSPECT_PATH,
  WINDOW_CREDENTIALS_PATH,
} from './shell-socket.ts';

// 主进程认换包脚本还在不在，跟 host 判锁用同一个口径（需求 0226）
export { isLockOwnerRunning } from './host-lock.ts';
// 主进程的测试冒充 host.sock 时用：路径只在 shell-socket.ts 定一份，桌面端只能从启动器拿到
export {
  CONFIRM_INSTALL_PATH,
  INSTALL_RESULT_PATH,
  PLUGIN_HOLD_PATH,
  PLUGIN_RELEASE_PATH,
  prepareShellSocketPath,
  shellSocketPathOf,
} from './shell-socket.ts';

/** 怎么跑 host 的入口：可执行文件、参数，和给它的环境变量（数据目录、端口、凭据由启动器加上）。 */
export interface HostCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** host 的正式入口：Mac 客户端、开发脚本拉起的就是它。 */
export const HOST_ENTRY = fileURLToPath(new URL('main.ts', import.meta.url));

/** 主进程交给 host 的软件更新上下文和代理（需求 0225）。 */
export interface HostAppUpdate {
  readonly context: AppUpdateContext;
  /** 系统设置里给 GitHub 用的代理，`http://主机:端口`；直连是 undefined。 */
  readonly proxy: string | undefined;
}

/** 建启动器要的东西。 */
export interface LocalHostOptions {
  /** 数据目录（`OPENATELIER_HOME`）。 */
  readonly home: string;
  /** 怎么跑 host：一般是 {@link HOST_ENTRY}；已经在跑的 host 版本跟这个包不同就请它退出。 */
  readonly command: HostCommand;
  /**
   * 软件的完整版本号（构建出来的 app.json 里的），经 `OPENATELIER_APP_VERSION` 交给拉起的 host；在跑的 host 跟它
   * 同一版（不看提交号）才接上。
   */
  readonly appVersion: string;
  /** 软件更新：给了才查（正式签名的打包版）；开发版、ad-hoc 签的包不给，host 不查。 */
  readonly appUpdate?: HostAppUpdate | undefined;
  /**
   * 安装包带的插件包在哪（需求 0268）：只有打包的应用给。每次都显式写，没给就让子进程没有这个变量，继承来的同名变量不漏给 host。
   */
  readonly seedsDirectory?: string | undefined;
  /** 启动器自己的事（拉起、接回、重启、host 的标准错误）写到哪；不给就不记。 */
  readonly log?: ((message: string) => void) | undefined;
  /**
   * 以安全模式启动（需求 0267）：拉起的 host 只起系统插件。已经在跑的 host 模式跟这次要的不一样（看锁里记的），请它退出再拉起
   * 自己的；普通启动碰到在跑的安全模式 host 也一样。
   */
  readonly isSafeMode?: boolean | undefined;
}

/**
 * 交给 host 的两个更新变量，每次都由这里显式写：没给的写成 undefined（子进程就没有这个变量），免得从登录 shell
 * 继承来的同名变量被 host 当真（比如主进程判了直连，shell 里却有一个旧的代理）。
 */
function appUpdateVariablesOf(
  appUpdate: HostAppUpdate | undefined,
): Record<string, string | undefined> {
  return {
    [UPDATE_CONTEXT_VARIABLE]:
      appUpdate === undefined ? undefined : JSON.stringify(appUpdate.context),
    [UPDATE_PROXY_VARIABLE]: appUpdate?.proxy,
  };
}

/** 本机 host 的地址和这次会话的窗口凭据。 */
export interface LocalHostEndpoint {
  readonly address: string;
  readonly credential: string;
}

type HostChild = ChildProcessByStdio<Writable, Readable, Readable>;

/** 自己拉起的一个 host 进程。 */
interface SpawnedHost {
  readonly child: HostChild;
  readonly exited: Promise<void>;
}

interface LaunchedHost extends SpawnedHost {
  readonly line: LaunchLine;
}

const CREDENTIAL_BYTES = 32;
const FREE_PORT = 0;
// host 起来只建上下文、装插件、监听，引擎在后台起；机器很忙时也用不了这么久
const START_TIMEOUT_MS = 30_000;
// 照内部引擎重启的退避：1、2、4…最长 30 秒，连续跑满 60 秒清零
const RESTART_DELAY_MIN_MS = 1000;
const RESTART_DELAY_MAX_MS = 30_000;
const RESTART_DELAY_GROWTH = 2;
const STABLE_RUN_MS = 60_000;
const ATTACHED_POLL_MS = 2000;
// 请 host 退出后等它这么久，还在就强杀（它自己停插件最多 10 秒）
const EXIT_WAIT_MS = 15_000;
const EXIT_POLL_MS = 100;
// 别的 host 抢到了锁、还没监听好（RUNNING 里没有端口）：等一会儿再看
const NOT_LISTENING_RETRY_MS = 500;
const MAX_LAUNCH_ATTEMPTS = 20;
const STDERR_TAIL_CHARACTERS = 4000;
const OK = 200;
const NO_CONTENT = 204;
const NOT_FOUND = 404;
const INTERNAL_ERROR = 500;
/** 经 host.sock 问 host 的事最多等这么久：装更新前 host 拿一次总清单最多 10 秒（设计第 8.2 节），再留些余量。 */
const SHELL_SOCKET_TIMEOUT_MS = 15_000;

function addressOf(port: number): string {
  return `ws://127.0.0.1:${port}/ws`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// 发信号时进程刚好已经退了（ESRCH）不算错：要的就是它不在
function signalIfRunning(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if (!(error instanceof Error && Reflect.get(error, 'code') === 'ESRCH')) {
      throw error;
    }
  }
}

async function waitUntilGone(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (isPidRunning(pid)) {
    if (Date.now() >= deadline) {
      return false;
    }
    await sleep(EXIT_POLL_MS);
  }
  return true;
}

/** 请别人拉起的 host 退出：SIGTERM，{@link EXIT_WAIT_MS} 还在就 SIGKILL。 */
async function terminateHost(pid: number): Promise<void> {
  signalIfRunning(pid, 'SIGTERM');
  const isGone = await waitUntilGone(pid, EXIT_WAIT_MS);
  if (!isGone) {
    signalIfRunning(pid, 'SIGKILL');
    await waitUntilGone(pid, EXIT_WAIT_MS);
  }
}

// 读 host 打的第一行 READY 或 RUNNING；没打就退出、超时都算启动失败，带上它的标准错误
function firstLaunchLine(child: HostChild, exited: Promise<void>): Promise<LaunchLine> {
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL_CHARACTERS);
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`host ${START_TIMEOUT_MS} 毫秒还没起好`));
    }, START_TIMEOUT_MS);
    createInterface({ input: child.stdout }).on('line', (text) => {
      try {
        const line = parseLaunchLine(text);
        if (line !== undefined) {
          clearTimeout(timer);
          resolve(line);
        }
      } catch (error) {
        reject(error);
      }
    });
    void exited.then(() => {
      clearTimeout(timer);
      reject(new Error(`host 没起好就退出了：${stderr.trim()}`));
    });
  });
}

interface ShellSocketReply {
  readonly status: number | undefined;
  readonly text: string;
}

/**
 * 经这个数据目录的 `host.sock`（`shellSocketPathOf`，跟 host 用同一个函数算）发一个 `POST`，正文是 JSON。
 * {@link SHELL_SOCKET_TIMEOUT_MS} 内没回就放弃。
 * @throws 连不上（host 不在、数据目录不在）、超时；报错都带上套接字的路径
 */
function postToShellSocket(home: string, path: string, body: unknown): Promise<ShellSocketReply> {
  let socketPath: string;
  try {
    socketPath = shellSocketPathOf(home);
  } catch (error) {
    return Promise.reject(
      new Error(`连不上 host.sock：数据目录 ${home} 读不出（${String(error)}）`, { cause: error }),
    );
  }
  return new Promise((resolve, reject) => {
    const sent = request(
      {
        socketPath,
        path,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        timeout: SHELL_SOCKET_TIMEOUT_MS,
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode, text }));
        response.on('error', reject);
      },
    );
    let isTimedOut = false;
    sent.on('timeout', () => {
      isTimedOut = true;
      sent.destroy(
        new Error(
          `超时：host.sock（${socketPath}）${String(SHELL_SOCKET_TIMEOUT_MS)} 毫秒没有回应`,
        ),
      );
    });
    // 日志里分得清是连不上还是超时（需求 0258）
    sent.on('error', (error) =>
      reject(
        isTimedOut
          ? error
          : new Error(`连不上 host.sock（${socketPath}）：${error.message}`, { cause: error }),
      ),
    );
    sent.end(JSON.stringify(body));
  });
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON：跟格式不对一样，由调用方报「host 没回能不能装」
    return undefined;
  }
}

/** 经 `host.sock` 给已经在跑的 host 登记这份凭据。 */
async function registerCredential(home: string, credential: string): Promise<void> {
  const reply = await postToShellSocket(home, WINDOW_CREDENTIALS_PATH, { credential });
  if (reply.status !== NO_CONTENT) {
    throw new Error(`host.sock 没收下凭据：${reply.status ?? '没有状态码'}`);
  }
}

/**
 * 装软件更新之前，请本机 host 的检查器马上再拿一次总清单，看这一版还能不能装（需求 0225，设计第 8.2 节第 2 步）。
 * 只有拉起 host 的一方（主进程）调得到：走 `host.sock`，页面连不上。
 * @throws 连不上 host、超时、host 回的不对时（调用方当「拿不到」处理）
 */
export async function confirmAppInstall(
  home: string,
  version: string,
): Promise<InstallConfirmation> {
  const reply = await postToShellSocket(home, CONFIRM_INSTALL_PATH, { version });
  const parsed =
    reply.status === OK ? installConfirmationSchema.safeParse(jsonOf(reply.text)) : undefined;
  if (parsed?.success !== true) {
    throw new Error(`host 没回能不能装：${reply.status ?? '没有状态码'}`);
  }
  return parsed.data;
}

/**
 * 把换包结果（`swap-result.json` 的内容）交给本机 host 的检查器记下（需求 0225，设计第 8.4 节）。
 * @throws 连不上 host、超时、host 没收下时
 */
export async function recordAppInstallResult(
  home: string,
  result: AppInstallResult,
): Promise<void> {
  const reply = await postToShellSocket(home, INSTALL_RESULT_PATH, result);
  if (reply.status !== NO_CONTENT) {
    throw new Error(`host 没收下换包结果：${reply.status ?? '没有状态码'}`);
  }
}

/** host.sock 回的不是要的那样：哪个状态码、是什么意思（日志里分得清是哪一种，需求 0258）。 */
function replyProblemOf(reply: ShellSocketReply): string {
  if (reply.status === NOT_FOUND) {
    return '回 404，没有这条路由（0258 以前的 host）';
  }
  if (reply.status === INTERNAL_ERROR) {
    return '回 500，host 出错了';
  }
  return reply.status === undefined ? '没有状态码' : `回 ${String(reply.status)}，回答的格式不对`;
}

/**
 * 软件换包前请本机 host 关上插件的操作队列（需求 0258，设计第 10.4 节）：有插件正在换回 `busy`（不等），没有就关上回
 * `held`，之后排到的插件换上等着，直到 {@link releasePlugins} 或者 2 分钟后 host 自己打开。
 * @throws 连不上 host、超时、host 回的不对时（旧版 host 没有这条路由也是）
 */
export async function holdPlugins(home: string): Promise<PluginHoldAnswer> {
  const reply = await postToShellSocket(home, PLUGIN_HOLD_PATH, {});
  const parsed =
    reply.status === OK ? pluginHoldReplySchema.safeParse(jsonOf(reply.text)) : undefined;
  if (parsed?.success !== true) {
    throw new Error(`host 没回插件队列关没关上：${replyProblemOf(reply)}`);
  }
  return parsed.data.answer;
}

/**
 * 决定不换包了：请本机 host 打开插件的操作队列（需求 0258）。
 * @throws 连不上 host、超时、host 没收下时
 */
export async function releasePlugins(home: string): Promise<void> {
  const reply = await postToShellSocket(home, PLUGIN_RELEASE_PATH, {});
  if (reply.status !== NO_CONTENT) {
    throw new Error(`host 没打开插件队列：${replyProblemOf(reply)}`);
  }
}

/**
 * 主进程报这个窗口的画布可疑（需求 0265）：窗口看得见时 15 秒没收到第一帧、渲染进程没响应。host 按起不来换下这个窗口在等的
 * 画布；回要不要整页重载这个窗口。
 * @throws 连不上 host、超时、host 回的不对时
 */
export async function reportUiSuspect(home: string, suspect: UiSuspectRequest): Promise<boolean> {
  const reply = await postToShellSocket(home, UI_SUSPECT_PATH, suspect);
  const parsed =
    reply.status === OK ? uiSuspectReplySchema.safeParse(jsonOf(reply.text)) : undefined;
  if (parsed?.success !== true) {
    throw new Error(`host 没收下画布可疑：${replyProblemOf(reply)}`);
  }
  return parsed.data.reload;
}

/**
 * 本机的 host：数据目录上没有就拉起一个，有同版本的就接上，版本不同就请它退出再拉起自己的。
 * 拉起的 host 意外退出、接上的 host 不在了，都按退避重新拉起；端口先用原来的，被别人占了才换，换了经 `onEndpointChange` 说。
 */
export class LocalHost {
  private readonly options: LocalHostOptions;
  private readonly credential = randomBytes(CREDENTIAL_BYTES).toString('base64url');
  private readonly listeners = new Set<(endpoint: LocalHostEndpoint) => void>();
  private endpoint: LocalHostEndpoint | undefined;
  private starting: Promise<LocalHostEndpoint> | undefined;
  // 从拉起那一刻记到它退出：还没起好的也算，停下时才等得到它
  private spawned: SpawnedHost | undefined;
  private stopWatchingAttached: (() => void) | undefined;
  // 接上的 host 的进程号：装软件更新前要连它一起停
  private attachedPid: number | undefined;
  private restartTimer: ReturnType<typeof setTimeout> | undefined;
  private restartDelayMs = RESTART_DELAY_MIN_MS;
  private upSince = 0;
  private isStopped = false;

  constructor(options: LocalHostOptions) {
    this.options = options;
  }

  /**
   * 拉起或接上 host，给出地址和凭据；起好以后再调给的是同一个结果，没起来的下次调重新试。
   * @throws 起不来时（启动失败、超时、接不上），或者起好之前就停下了
   */
  start(): Promise<LocalHostEndpoint> {
    this.starting ??= this.bringUp(FREE_PORT).catch((error: unknown) => {
      this.starting = undefined;
      throw error;
    });
    return this.starting;
  }

  /** 现在的地址和凭据；还没起好时没有。 */
  current(): LocalHostEndpoint | undefined {
    return this.endpoint;
  }

  /** 地址变了（重新拉起时原来的端口被占了）时通知；返回退订的函数。 */
  onEndpointChange(listener: (endpoint: LocalHostEndpoint) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * 停下：自己拉起的 host 关掉标准输入让它停干净，15 秒还在就强杀；接上的、别人起的不动。
   * 还没起好的 host 也一样：它起好后看到标准输入关了就停，等它退出了才返回，返回以后没有人再写数据目录。
   */
  async stop(): Promise<void> {
    this.isStopped = true;
    clearTimeout(this.restartTimer);
    this.stopWatchingAttached?.();
    if (this.spawned === undefined) {
      return;
    }
    const { child, exited } = this.spawned;
    child.stdin.end();
    const isGone = await Promise.race([exited.then(() => true), sleep(EXIT_WAIT_MS, false)]);
    if (!isGone) {
      child.kill('SIGKILL');
      await exited;
    }
  }

  /**
   * 装软件更新之前停（需求 0226）：自己拉起的照 {@link stop}；接上的、别人拉起的同版本 host 也请它退出，
   * 换包时数据目录里不能还有 host 和引擎在跑。返回以后两种都已经退出了。
   */
  async stopIncludingAttached(): Promise<void> {
    const attached = this.attachedPid;
    await this.stop();
    if (attached !== undefined) {
      this.log(`装更新前请接上的 host（进程 ${String(attached)}）退出`);
      await terminateHost(attached);
    }
  }

  private async bringUp(port: number): Promise<LocalHostEndpoint> {
    for (let attempt = 0; attempt < MAX_LAUNCH_ATTEMPTS; attempt += 1) {
      this.throwIfStopped();
      const launched = await this.launch(port);
      this.throwIfStopped();
      if (launched.line.kind === 'ready') {
        this.adopt(launched);
        return this.publish(launched.line.port);
      }
      await launched.exited;
      const endpoint = await this.settleRunning(launched.line);
      if (endpoint !== undefined) {
        return endpoint;
      }
    }
    throw new Error(
      `试了 ${MAX_LAUNCH_ATTEMPTS} 次还是没能拉起或接上 ${this.options.home} 的 host`,
    );
  }

  // 起到一半使用方停下了：已经拉起的那个由 stop 去停，这里不再往下走
  private throwIfStopped(): void {
    if (this.isStopped) {
      throw new Error('host 还没起好，启动器已经停下了');
    }
  }

  private async launch(port: number): Promise<LaunchedHost> {
    const { command, home } = this.options;
    const child = spawn(command.executable, command.args, {
      env: {
        ...command.env,
        OPENATELIER_HOME: home,
        OPENATELIER_PORT: String(port),
        OPENATELIER_WINDOW_CREDENTIAL: this.credential,
        OPENATELIER_APP_VERSION: this.options.appVersion,
        ...appUpdateVariablesOf(this.options.appUpdate),
        [SEEDS_DIRECTORY_VARIABLE]: this.options.seedsDirectory,
        ...(this.options.isSafeMode === true ? { [SAFE_MODE_VARIABLE]: SAFE_MODE_ON } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    const spawned = { child, exited };
    this.spawned = spawned;
    void exited.then(() => {
      if (this.spawned === spawned) {
        this.spawned = undefined;
      }
    });
    return { ...spawned, line: await firstLaunchLine(child, exited) };
  }

  // 已经有 host 在跑：同版本、同模式、监听好了就接上；还没监听好就等一会儿再试；版本或者模式（安全模式与否）不同，就请它退出，
  // 再试一次（两个方向一样，需求 0267）
  private async settleRunning(running: RunningLine): Promise<LocalHostEndpoint | undefined> {
    const isWantedSafe = this.options.isSafeMode === true;
    if ((running.isSafeMode === true) !== isWantedSafe) {
      this.log(`已经在跑的 host（进程 ${running.pid}）跟这次要的模式不一样，请它退出`);
      await terminateHost(running.pid);
      return undefined;
    }
    const isSameVersion = isSameRelease(running.version, this.options.appVersion);
    if (isSameVersion && running.port !== null) {
      await registerCredential(this.options.home, this.credential);
      this.watchAttached(running.pid);
      this.log(`接上了已经在跑的 host（进程 ${running.pid}，端口 ${running.port}）`);
      return this.publish(running.port);
    }
    if (isSameVersion) {
      await sleep(NOT_LISTENING_RETRY_MS);
      return undefined;
    }
    this.log(`已经在跑的 host 版本是 ${running.version ?? '未知'}，请它退出`);
    await terminateHost(running.pid);
    return undefined;
  }

  private adopt(launched: LaunchedHost): void {
    this.upSince = Date.now();
    void launched.exited.then(() => this.onHostGone('拉起的 host 退出了'));
  }

  private watchAttached(pid: number): void {
    if (this.isStopped) {
      return;
    }
    this.upSince = Date.now();
    this.attachedPid = pid;
    const timer = setInterval(() => {
      if (!isPidRunning(pid)) {
        this.stopWatchingAttached?.();
        this.onHostGone(`接上的 host（进程 ${pid}）不在了`);
      }
    }, ATTACHED_POLL_MS);
    this.stopWatchingAttached = () => {
      clearInterval(timer);
      this.stopWatchingAttached = undefined;
      this.attachedPid = undefined;
    };
  }

  private onHostGone(why: string): void {
    if (this.isStopped) {
      return;
    }
    const hasRunStably = Date.now() - this.upSince >= STABLE_RUN_MS;
    if (hasRunStably) {
      this.restartDelayMs = RESTART_DELAY_MIN_MS;
    }
    const delay = this.restartDelayMs;
    this.restartDelayMs = Math.min(
      this.restartDelayMs * RESTART_DELAY_GROWTH,
      RESTART_DELAY_MAX_MS,
    );
    this.log(`${why}，${delay} 毫秒后重新拉起`);
    this.restartTimer = setTimeout(() => void this.restart(), delay);
  }

  // 先用原来的端口，页面手里的地址不用换；拉不起来（多半是端口被占了）再用空闲端口；都不行就接着退避
  private async restart(): Promise<void> {
    if (this.isStopped) {
      return;
    }
    const previousPort = this.endpoint === undefined ? FREE_PORT : portOf(this.endpoint);
    try {
      await this.bringUp(previousPort);
    } catch (samePortError) {
      this.log(`用原来的端口没拉起来：${describe(samePortError)}`);
      try {
        await this.bringUp(FREE_PORT);
      } catch (error) {
        this.onHostGone(`没拉起来：${describe(error)}`);
      }
    }
  }

  private publish(port: number): LocalHostEndpoint {
    const address = addressOf(port);
    const hasChanged = this.endpoint !== undefined && this.endpoint.address !== address;
    this.endpoint = { address, credential: this.credential };
    if (hasChanged) {
      for (const listener of this.listeners) {
        listener(this.endpoint);
      }
    }
    return this.endpoint;
  }

  private log(message: string): void {
    this.options.log?.(message);
  }
}

function portOf(endpoint: LocalHostEndpoint): number {
  return Number(new URL(endpoint.address).port);
}
