import { RemoteError, type ProvidedService, type ServiceStatus } from '@openatelier/sdk';
import type { EnginePort } from '../client/engine-port.ts';
import type { EngineRuntimeState } from '../runtime/engine-runtime.ts';
import { EngineSession } from './engine-session.ts';
import type { SessionSource } from './services.ts';
import type { UnreadMarks } from './unread-marks.ts';
import type { TimelineFeedLog } from './timeline-feed.ts';

/** 生命周期要用的东西：提供出去的服务、连上引擎时怎么拿到引擎、日志、私有目录的根。 */
export interface ServiceLifecycleOptions {
  readonly services: readonly ProvidedService[];
  readonly connect: () => EnginePort;
  readonly log: TimelineFeedLog;
  readonly privateRoot: string;
  /** 交给会话：自己配的模型提供方扩展了哪个 CLI，见 `EngineSessionOptions.cliOf`。 */
  readonly cliOf?: (providerId: string) => string | undefined;
  /** 引擎存上传文件的目录（看图时只认这里面的）。 */
  readonly uploadsRoot: string;
  /** 用户标回未读的对话（需求 0159），每次建会话都交给它同一份；读文件要一会儿，所以给的是读好的承诺。 */
  readonly unreadMarks: Promise<UnreadMarks>;
}

const STARTING: ServiceStatus = { available: false, reason: 'starting' };
const CRASHED: ServiceStatus = { available: false, reason: 'crashed' };
const DISABLED: ServiceStatus = { available: false, reason: 'disabled' };
const AVAILABLE: ServiceStatus = { available: true };

/**
 * 跟引擎的连接断了以后，这么久之内连回来就当没断过：服务一直报可用，期间的调用等着新会话。正常连回来只要几百毫秒，
 * 机器忙时一两秒；不等这一下，界面会为一两秒的断开闪一次横幅。
 */
export const RECONNECT_QUIET_MS = 3_000;

// 引擎运行时的状态 → 服务的可用状态（`running` 的时候会话建好才标可用，不查这张表）。
// 崩了重启中、版本对不上起不来、连接断了过了静默期还没连回来，对客户端都是「崩了」
const UNAVAILABLE_STATUS: Readonly<Record<EngineRuntimeState['status'], ServiceStatus>> = {
  starting: STARTING,
  reconnecting: CRASHED,
  restarting: CRASHED,
  failed: CRASHED,
  stopping: DISABLED,
  stopped: DISABLED,
  running: DISABLED,
};

function notReady(): RemoteError {
  return new RemoteError({ code: 'UNAVAILABLE', message: '对话服务还没准备好' });
}

/** 连接断了、还在静默期里：等着新会话的调用，和到点报「崩了」的计时。 */
interface QuietWindow {
  readonly waiters: PromiseWithResolvers<EngineSession>[];
  readonly timer: NodeJS.Timeout;
}

/**
 * 服务跟着引擎走：引擎每连上一次开一个新的会话，会话建好了服务才标可用；引擎断开（崩了、重启、停了）就扔掉会话、
 * 标不可用。服务本身一直在，不撤：客户端看 `host.status` 知道什么时候能用，从不可用变回可用时自己重订。
 * 只是连接断了、引擎还在时先不报，见 {@link RECONNECT_QUIET_MS}。
 * 状态变化排成一条链一个一个处理，迟到的旧会话直接关掉，不会出现半旧半新。
 */
export class ServiceLifecycle implements SessionSource {
  private readonly options: ServiceLifecycleOptions;
  private current: EngineSession | undefined;
  private reported: ServiceStatus = STARTING;
  private quiet: QuietWindow | undefined;
  private generation = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(options: ServiceLifecycleOptions) {
    this.options = options;
    this.setStatus(STARTING);
  }

  /** 当前连着的引擎会话；连接断了的静默期里等它连回来，没连着回 `UNAVAILABLE`。 */
  async session(): Promise<EngineSession> {
    if (this.current !== undefined) {
      return this.current;
    }
    if (this.quiet === undefined) {
      throw notReady();
    }
    const waiter = Promise.withResolvers<EngineSession>();
    this.quiet.waiters.push(waiter);
    return waiter.promise;
  }

  /** 引擎运行时的状态变了。 */
  update(state: EngineRuntimeState): void {
    this.generation += 1;
    const generation = this.generation;
    this.chain = this.chain
      .then(() => this.apply(state, generation))
      .catch((error: unknown) => {
        this.options.log('引擎会话没建起来，服务先标不可用', { error: String(error) });
        this.report(CRASHED);
      });
  }

  /** 关掉当前的会话。插件停的时候调；服务随插件一起撤，不再改它们的状态。 */
  async close(): Promise<void> {
    this.generation += 1;
    await this.chain;
    this.endQuiet();
    await this.dropSession();
  }

  /** 等排着的状态变化都处理完（测试和停止时用）。 */
  async settled(): Promise<void> {
    await this.chain;
  }

  private async apply(state: EngineRuntimeState, generation: number): Promise<void> {
    const isQuietReconnect = state.status === 'reconnecting' && this.reported.available;
    // 先开静默期再扔旧会话：中间进来的调用要么还拿到旧会话，要么排进静默期等新的，不会在报着可用时回不可用
    if (isQuietReconnect) {
      this.beginQuiet();
    }
    await this.dropSession();
    if (isQuietReconnect) {
      return;
    }
    if (state.status !== 'running') {
      this.report(UNAVAILABLE_STATUS[state.status]);
      return;
    }
    await this.openSession(generation);
  }

  // 引擎连上了：建新会话，静默期里等着的调用交给它，再报可用
  private async openSession(generation: number): Promise<void> {
    const session = await EngineSession.start(this.options.connect(), {
      log: this.options.log,
      privateRoot: this.options.privateRoot,
      uploadsRoot: this.options.uploadsRoot,
      unreadMarks: await this.options.unreadMarks,
      ...(this.options.cliOf === undefined ? {} : { cliOf: this.options.cliOf }),
    });
    if (generation !== this.generation) {
      await session.close();
      return;
    }
    this.current = session;
    for (const waiter of this.quiet?.waiters ?? []) {
      waiter.resolve(session);
    }
    // 静默期里连回来的，断开没报出去：也挨着报一次不可用，客户端看到「不可用→可用」才会重订，旧会话上的订阅已经没人推了
    if (this.reported.available) {
      this.report(CRASHED);
    }
    this.report(AVAILABLE);
  }

  // 已经在静默期里就沿用它（原来的截止时刻、原来等着的调用）：上一次「连上」还在建会话时又断了，那次「连上」作废，
  // 这一次断开接着算，另开一个会把前面等着的调用和计时器丢下
  private beginQuiet(): void {
    if (this.quiet !== undefined) {
      return;
    }
    const timer = setTimeout(() => this.report(CRASHED), RECONNECT_QUIET_MS);
    this.quiet = { waiters: [], timer };
  }

  // 静默期结束（连回来了、到点了、引擎变成别的状态）：还在等的调用回 UNAVAILABLE；连回来时它们已经拿到新会话
  private endQuiet(): void {
    const quiet = this.quiet;
    this.quiet = undefined;
    if (quiet === undefined) {
      return;
    }
    clearTimeout(quiet.timer);
    for (const waiter of quiet.waiters) {
      waiter.reject(notReady());
    }
  }

  private async dropSession(): Promise<void> {
    const previous = this.current;
    this.current = undefined;
    await previous?.close();
  }

  // 报出去的状态都经这里：报了就算静默期结束
  private report(status: ServiceStatus): void {
    this.endQuiet();
    this.reported = status;
    this.setStatus(status);
  }

  private setStatus(status: ServiceStatus): void {
    for (const service of this.options.services) {
      service.setStatus(status);
    }
  }
}
