/**
 * 内嵌引擎的运行时：生成配置、起进程、连上并核对版本、连接断了换一个客户端连回去、崩了按退避重启、停的时候清干净
 * 整棵进程树。状态变化可订阅；连上以后经 `client` 拿到引擎的客户端。挂成 host 插件、翻译成我们的契约都不在这里。
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHostClient } from '@getpaseo/client/node';
import type { EngineProviderOverride } from '../config/custom-providers.ts';
import { prepareEngineHome, type PreparedEngineHome } from '../config/engine-home.ts';
import { connectionTarget } from '../config/listen-address.ts';
import { buildEngineEnvironment } from './engine-environment.ts';
import { locateEnginePackage, type EnginePackage } from './engine-package.ts';
import { clearEnginesUnder, EngineProcess } from './engine-process.ts';

/** 引擎的客户端。 */
export type EngineClient = ReturnType<typeof createHostClient>;

/**
 * 运行时处在哪一步。`reconnecting` 是连接断了、引擎进程还在，正对同一个引擎重连；`failed` 只在版本对不上时出现，
 * 不再自动重启。
 */
type EngineRuntimeStatus =
  'stopped' | 'starting' | 'running' | 'reconnecting' | 'restarting' | 'stopping' | 'failed';

/** 运行时的状态。 */
export interface EngineRuntimeState {
  readonly status: EngineRuntimeStatus;
  /** 连续第几次重启；正常跑起来过一阵后归零。 */
  readonly restartAttempt: number;
  /** 下一次重启前等多久；不在重启时是 0。 */
  readonly restartDelayMs: number;
  /** 最近一次出错的原因：崩溃、启动超时、连接断了、版本不一致。 */
  readonly error: string | undefined;
}

/** 运行时的选项。 */
export interface EngineRuntimeOptions {
  /** 引擎的数据目录：插件的 `ctx.self.dataDir`。 */
  readonly engineHome: string;
  /** 引擎进程从哪份环境变量起算；默认是 host 自己的。测试经它注入假接口和临时目录。 */
  readonly baseEnvironment?: NodeJS.ProcessEnv;
  /** 跑哪个装好的引擎包；默认从本插件的依赖里找。 */
  readonly enginePackage?: EnginePackage;
  /** 每次起引擎前取一次自己配的模型提供方（需求 0066），所以改了重启引擎就生效；不给就是没有。 */
  readonly customProviders?: () => Promise<Readonly<Record<string, EngineProviderOverride>>>;
  /**
   * 连引擎最多等多久（起引擎时等它开始监听、连接断了时等它接回），超过就当崩了重起；默认 60 秒。每次握手也不超过它。
   * 测试经它把「引擎进程活着却一直连不上」缩短到几秒。
   */
  readonly connectTimeoutMs?: number;
}

/** 引擎握手报的版本跟装好的包对不上：可能连上了一个残留的旧引擎。 */
export class EngineVersionMismatchError extends Error {
  override readonly name = 'EngineVersionMismatchError';
}

interface EngineRun {
  readonly process: EngineProcess;
  // 连接断了重连时还连这个地址、用这个密码
  readonly prepared: PreparedEngineHome;
  client: EngineClient | undefined;
  // 第一次连上的时刻；重连不改它，进程跑了多久按它算
  connectedAt: number | undefined;
}

const CLIENT_ID_PREFIX = 'openatelier-host';
const RESTART_BASE_DELAY_MS = 1_000;
const RESTART_BACKOFF_FACTOR = 2;
const RESTART_MAX_DELAY_MS = 30_000;
// 跑满这么久再崩，算一次新的故障，重启间隔从头算
const STABLE_RUN_MS = RESTART_MAX_DELAY_MS;
// 冷启动实测 2 秒左右能连（19 个内置插件每次都要编译），机器忙时会慢很多；连接断了重连也以它为限，
// 进程活着却这么久都连不上，多半卡死了，当崩了重起。到点前开始的最后一次连接还要等它握手超时，所以最长约
// 60 + 15 秒
const CONNECT_TIMEOUT_MS = 60_000;
// 每次握手最多等多久：照引擎客户端自己的默认
const HANDSHAKE_TIMEOUT_MS = 15_000;
const CONNECT_RETRY_MS = 200;
const INITIAL_STATE: EngineRuntimeState = {
  status: 'stopped',
  restartAttempt: 0,
  restartDelayMs: 0,
  error: undefined,
};

/** 握手报的版本跟装好的包对不上就抛 EngineVersionMismatchError。 */
export function checkEngineVersion(reported: string | null | undefined, installed: string): void {
  if (reported !== installed) {
    throw new EngineVersionMismatchError(
      `引擎报的版本是 ${reported ?? '（没报版本）'}，装好的是 ${installed}，不接`,
    );
  }
}

/** 第 attempt 次重启前等多久：1、2、4……秒，最长 30 秒。 */
export function restartDelayMs(attempt: number): number {
  const delay = RESTART_BASE_DELAY_MS * RESTART_BACKOFF_FACTOR ** Math.max(0, attempt - 1);
  return Math.min(delay, RESTART_MAX_DELAY_MS);
}

/** 内嵌引擎的运行时。 */
export class EngineRuntime {
  readonly enginePackage: EnginePackage;
  readonly #options: EngineRuntimeOptions;
  readonly #listeners = new Set<(state: EngineRuntimeState) => void>();
  #state = INITIAL_STATE;
  #run: EngineRun | undefined;
  // 最近一次启动，到连上或者没起成为止
  #launching: Promise<void> | undefined;
  #restartTimer: NodeJS.Timeout | undefined;
  #isStopRequested = false;
  #firstRunning: PromiseWithResolvers<void> | undefined;

  constructor(options: EngineRuntimeOptions) {
    this.#options = options;
    this.enginePackage = options.enginePackage ?? locateEnginePackage();
  }

  get state(): EngineRuntimeState {
    return this.#state;
  }

  /** 连着的引擎客户端；不在 `running` 时抛错。 */
  get client(): EngineClient {
    const client = this.#run?.client;
    if (this.#state.status !== 'running' || client === undefined) {
      throw new Error(`引擎还没连上（现在是 ${this.#state.status}）`);
    }
    return client;
  }

  /** 引擎 supervisor 的进程号，也是它那个进程组的组号；没在跑时是 undefined。 */
  get supervisorPid(): number | undefined {
    return this.#run?.process.pid;
  }

  /** 订阅状态变化，返回取消订阅的函数。 */
  subscribe(listener: (state: EngineRuntimeState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 起引擎，等它第一次连上并核对过版本。版本对不上时抛 EngineVersionMismatchError；崩了会自己重启。 */
  async start(): Promise<void> {
    const canStart = this.#state.status === 'stopped' || this.#state.status === 'failed';
    if (!canStart) {
      throw new Error(`引擎已经在 ${this.#state.status}，不能再起一次`);
    }
    this.#isStopRequested = false;
    this.#firstRunning = Promise.withResolvers<void>();
    this.#setState({ ...INITIAL_STATE, status: 'starting' });
    this.#launching = this.#launch();
    await this.#firstRunning.promise;
  }

  /**
   * 停引擎：SIGTERM 给 supervisor，超时就按进程组强杀，最后清掉整棵树里剩下的。起到一半的那一次也等它收住：
   * 返回以后没有引擎进程，也没有人再写数据目录。
   */
  async stop(): Promise<void> {
    this.#isStopRequested = true;
    clearTimeout(this.#restartTimer);
    const run = this.#run;
    this.#run = undefined;
    if (run !== undefined) {
      this.#setState({ ...this.#state, status: 'stopping' });
      await run.client?.close();
      await run.process.stop();
    }
    await this.#launching;
    this.#setState({ ...INITIAL_STATE, status: 'stopped' });
    this.#firstRunning?.reject(new Error('引擎在第一次连上之前就被停了'));
  }

  async #launch(): Promise<void> {
    let run: EngineRun | undefined;
    try {
      const customProviders = (await this.#options.customProviders?.()) ?? {};
      const prepared = await prepareEngineHome(this.#options.engineHome, customProviders);
      // 准备的时候有人调了 stop()：它在等这一次收住，不再起进程
      if (this.#isStopRequested) {
        return;
      }
      await clearEnginesUnder(prepared.engineHome);
      run = { process: this.#spawn(prepared), prepared, client: undefined, connectedAt: undefined };
      this.#run = run;
      await this.#attach(run);
      this.#watchForCrash(run);
    } catch (error) {
      await this.#handleLaunchFailure(run, error);
    }
  }

  // 连上这次运行的引擎、核对版本、盯住连接，然后报 running；起引擎和连接断了重连都走这里
  async #attach(run: EngineRun): Promise<void> {
    const client = await this.#connect(run.prepared, run.process);
    // 连上的同时有人调了 stop()，或者这次运行已经被收掉（重连时进程退出、要重起了）：那边在停进程，
    // 这里只把新连接关掉，不再报 running
    if (this.#isStopRequested || this.#run !== run) {
      await client.close();
      return;
    }
    run.client = client;
    checkEngineVersion(client.getLastServerInfoMessage()?.version, this.enginePackage.version);
    run.connectedAt ??= Date.now();
    this.#watchConnection(run, client);
    this.#setState({ ...this.#state, status: 'running', restartDelayMs: 0, error: undefined });
    this.#firstRunning?.resolve();
  }

  #spawn(prepared: PreparedEngineHome): EngineProcess {
    const baseEnvironment = this.#options.baseEnvironment ?? process.env;
    return EngineProcess.spawn({
      supervisorEntrypoint: this.enginePackage.supervisorEntrypoint,
      engineHome: prepared.engineHome,
      environment: buildEngineEnvironment(baseEnvironment, prepared.engineHome),
      outputLogPath: prepared.outputLogPath,
    });
  }

  // supervisor 起来到 daemon 开始监听要几秒；在那之前连接会失败，隔一会儿重连，直到连上、进程退出或超时
  async #connect(
    prepared: PreparedEngineHome,
    engineProcess: EngineProcess,
  ): Promise<EngineClient> {
    const timeoutMs = this.#options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (engineProcess.hasExited || this.#isStopRequested) {
        const reason = engineProcess.exitDescription || '被要求停止';
        throw new Error(
          `引擎进程在连上之前就退出了（${reason}），输出见 ${prepared.outputLogPath}`,
        );
      }
      // 每个客户端一个新标识：引擎按标识认会话，断开后留着等接回；同一个标识连回来会接回旧会话，
      // 前一个客户端订过的东西还挂在上面、会往新连接上推
      const client = createHostClient(connectionTarget(prepared.listen), {
        clientId: `${CLIENT_ID_PREFIX}-${randomUUID()}`,
        clientType: 'cli',
        password: prepared.password,
        reconnect: { enabled: false },
        connectTimeoutMs: Math.min(timeoutMs, HANDSHAKE_TIMEOUT_MS),
      });
      try {
        await client.connect();
        return client;
      } catch (error) {
        await client.close();
        if (Date.now() > deadline) {
          throw new Error(`引擎 ${timeoutMs} 毫秒内没连上`, { cause: error });
        }
      }
      await sleep(CONNECT_RETRY_MS);
    }
  }

  #watchForCrash(run: EngineRun): void {
    void run.process.exited.then(async () => {
      if (this.#run !== run || this.#isStopRequested) {
        return;
      }
      await this.#handleLaunchFailure(
        run,
        new Error(`引擎进程意外退出（${run.process.exitDescription}）`),
      );
      return;
    });
  }

  // 引擎关掉这条连接时（host 卡过了心跳租约、daemon 被 supervisor 重起了）supervisor 还活着，盯进程退出盯不到。
  // 客户端不自己重连（见 #connect），这里扔掉它、换一个新客户端对同一个引擎连回去
  #watchConnection(run: EngineRun, client: EngineClient): void {
    client.subscribeConnectionStatus((connection) => {
      const isCurrentClient = this.#run === run && run.client === client;
      if (connection.status !== 'disconnected' || !isCurrentClient || this.#isStopRequested) {
        return;
      }
      run.client = undefined;
      this.#setState({
        ...this.#state,
        status: 'reconnecting',
        error: `跟引擎的连接断了（${connection.reason ?? '没说原因'}）`,
      });
      this.#launching = this.#reconnect(run, client);
    });
  }

  async #reconnect(run: EngineRun, lostClient: EngineClient): Promise<void> {
    try {
      await lostClient.close();
      await this.#attach(run);
    } catch (error) {
      await this.#handleLaunchFailure(run, error);
    }
  }

  async #handleLaunchFailure(run: EngineRun | undefined, error: unknown): Promise<void> {
    // 这次运行已经有人收过了：重连时进程退出，盯退出的和重连的会各报一次；stop() 也会先把它摘掉
    if (run !== undefined && this.#run !== run) {
      return;
    }
    this.#run = undefined;
    await run?.client?.close();
    await run?.process.stop();
    if (this.#isStopRequested) {
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof EngineVersionMismatchError) {
      this.#setState({ ...INITIAL_STATE, status: 'failed', error: message });
      this.#firstRunning?.reject(error);
      return;
    }
    this.#scheduleRestart(run, message);
  }

  #scheduleRestart(run: EngineRun | undefined, reason: string): void {
    const ranStably =
      run?.connectedAt !== undefined && Date.now() - run.connectedAt >= STABLE_RUN_MS;
    const attempt = ranStably ? 1 : this.#state.restartAttempt + 1;
    const delay = restartDelayMs(attempt);
    this.#setState({
      status: 'restarting',
      restartAttempt: attempt,
      restartDelayMs: delay,
      error: reason,
    });
    this.#restartTimer = setTimeout(() => {
      this.#setState({ ...this.#state, status: 'starting', restartDelayMs: 0 });
      this.#launching = this.#launch();
    }, delay);
  }

  #setState(state: EngineRuntimeState): void {
    this.#state = state;
    for (const listener of this.#listeners) {
      listener(state);
    }
  }
}
