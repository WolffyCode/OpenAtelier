import type { ProvidedService, ServiceStatus } from '@openatelier/sdk';
import type { EnginePort } from '../client/engine-port.ts';
import type { EngineRuntimeState } from '../runtime/engine-runtime.ts';
import { EngineSession } from './engine-session.ts';
import type { SessionSource } from './services.ts';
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
}

const STARTING: ServiceStatus = { available: false, reason: 'starting' };
const CRASHED: ServiceStatus = { available: false, reason: 'crashed' };
const DISABLED: ServiceStatus = { available: false, reason: 'disabled' };
const AVAILABLE: ServiceStatus = { available: true };

// 引擎运行时的状态 → 服务的可用状态（`running` 的时候会话建好才标可用，不查这张表）。
// 崩了重启中、版本对不上起不来，对客户端都是「崩了」
const UNAVAILABLE_STATUS: Readonly<Record<EngineRuntimeState['status'], ServiceStatus>> = {
  starting: STARTING,
  restarting: CRASHED,
  failed: CRASHED,
  stopping: DISABLED,
  stopped: DISABLED,
  running: DISABLED,
};

/**
 * 服务跟着引擎走：引擎每连上一次开一个新的会话，会话建好了服务才标可用；引擎断开（崩了、重启、停了）就扔掉会话、
 * 标不可用。服务本身一直在，不撤：客户端看 `host.status` 知道什么时候能用，恢复后自己重订。
 * 状态变化排成一条链一个一个处理，迟到的旧会话直接关掉，不会出现半旧半新。
 */
export class ServiceLifecycle implements SessionSource {
  private readonly options: ServiceLifecycleOptions;
  private session: EngineSession | undefined;
  private generation = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(options: ServiceLifecycleOptions) {
    this.options = options;
    this.setStatus(STARTING);
  }

  /** 当前连着的引擎会话；没连着时没有。 */
  current(): EngineSession | undefined {
    return this.session;
  }

  /** 引擎运行时的状态变了。 */
  update(state: EngineRuntimeState): void {
    this.generation += 1;
    const generation = this.generation;
    this.chain = this.chain
      .then(() => this.apply(state, generation))
      .catch((error: unknown) => {
        this.options.log('引擎会话没建起来，服务先标不可用', { error: String(error) });
        this.setStatus(CRASHED);
      });
  }

  /** 关掉当前的会话。插件停的时候调；服务随插件一起撤，不再改它们的状态。 */
  async close(): Promise<void> {
    this.generation += 1;
    await this.chain;
    await this.dropSession();
  }

  /** 等排着的状态变化都处理完（测试和停止时用）。 */
  async settled(): Promise<void> {
    await this.chain;
  }

  private async apply(state: EngineRuntimeState, generation: number): Promise<void> {
    await this.dropSession();
    if (state.status !== 'running') {
      this.setStatus(UNAVAILABLE_STATUS[state.status]);
      return;
    }
    const session = await EngineSession.start(this.options.connect(), {
      log: this.options.log,
      privateRoot: this.options.privateRoot,
      uploadsRoot: this.options.uploadsRoot,
      ...(this.options.cliOf === undefined ? {} : { cliOf: this.options.cliOf }),
    });
    if (generation !== this.generation) {
      await session.close();
      return;
    }
    this.session = session;
    this.setStatus(AVAILABLE);
  }

  private async dropSession(): Promise<void> {
    const previous = this.session;
    this.session = undefined;
    await previous?.close();
  }

  private setStatus(status: ServiceStatus): void {
    for (const service of this.options.services) {
      service.setStatus(status);
    }
  }
}
