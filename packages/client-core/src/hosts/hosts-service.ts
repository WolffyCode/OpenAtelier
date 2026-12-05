import type { HostId, ServiceContract, TopicSpec } from '@openatelier/protocol';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import {
  HostConnection,
  type HostConnectionInfo,
  type HostConnectionOptions,
  type HostEndpoint,
} from './host-connection.ts';
import { createServiceProxy, type ServiceProxy } from './service-proxy.ts';
import type { TopicHandle, TopicListener, TopicRequest } from './topic-subscriptions.ts';

/** 订在一台还没连上过的 host 上的订阅：等报这个 hostId 的连接出现了再接上去。 */
interface WaitingWatch {
  readonly hostId: HostId;
  attach(connection: HostConnection): void;
}

/**
 * 客户端到各台 host 的连接 `ctx.hosts`：每个地址一条连接，后台的服务都经 {@link HostsService.proxy} 生成的代理调。
 * 登记时只给地址和凭据；hostId 照内部引擎的客户端，连上后认 host 自己报的（见 {@link HostsService.whenOnline}）。
 * 叫 `hosts` 而不叫各个服务的名字：host 那边会往自己的 `Context` 上挂 `agents`、`workspaces` 这些服务的实现，
 * 客户端挂同名的东西会让两边的代码读起来分不清在哪一侧。
 */
export class HostsService extends Service {
  private readonly connections = new Map<string, HostConnection>();
  private readonly changes = createChangeNotifier();
  private readonly waiting = new Set<WaitingWatch>();
  private readonly options: HostConnectionOptions;

  /** `options` 是每条连接共用的平台能力和客户端身份。 */
  constructor(ctx: Context, options: HostConnectionOptions) {
    super(ctx, 'hosts');
    this.options = options;
  }

  /**
   * 登记一个 host 的地址并开始连；返回撤掉的函数（断开、不再重连）。登记是调用方 fiber 上的副作用，插件卸掉时自动撤掉。
   * 要拿它的 hostId，等它连上：{@link HostsService.whenOnline}，或者 {@link HostsService.byAddress}。
   * @throws 这个地址已经登记过时
   */
  add(endpoint: HostEndpoint): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.connections.has(endpoint.address)) {
        throw new Error(`${endpoint.address} 已经登记过了`);
      }
      const connection = new HostConnection(endpoint, this.options);
      const stopWatching = connection.subscribe(() => {
        this.attachWaiting();
        this.changes.notify();
      });
      this.connections.set(endpoint.address, connection);
      connection.connect();
      this.changes.notify();
      return () => {
        stopWatching();
        connection.dispose();
        this.connections.delete(endpoint.address);
        this.changes.notify();
      };
    }, `ctx.hosts.add(${endpoint.address})`);
  }

  /** 按 hostId 找连接此刻的样子；没有连上过报这个 id 的 host 时返回 `undefined`。 */
  get(hostId: HostId): HostConnectionInfo | undefined {
    return this.connectionOf(hostId)?.current();
  }

  /** 按登记时的地址找连接此刻的样子（连上过以后 `hostId` 就有了）；没登记时返回 `undefined`。 */
  byAddress(address: string): HostConnectionInfo | undefined {
    return this.connections.get(address)?.current();
  }

  /**
   * 等这个地址上的连接第一次在线，返回 host 报的 hostId；已经在线的马上返回。不设超时，调用方要限时就自己跟定时器比。
   * @throws（Promise 失败）这个地址没登记、被撤掉了，或者 host 拒了连接时
   */
  whenOnline(address: string): Promise<HostId> {
    return new Promise((resolve, reject) => {
      const isSettled = () => {
        const info = this.byAddress(address);
        if (info?.state === 'online' && info.hostId !== null) {
          resolve(info.hostId);
          return true;
        }
        if (info === undefined || info.state === 'rejected') {
          reject(new Error(`连不上 ${address}：${info?.rejection ?? '没有登记'}`));
          return true;
        }
        return false;
      };
      if (isSettled()) {
        return;
      }
      const stopWatching = this.changes.subscribe(() => {
        if (isSettled()) {
          stopWatching();
        }
      });
    });
  }

  /** 所有登记了的连接，按登记的先后。 */
  list(): HostConnectionInfo[] {
    return [...this.connections.values()].map((connection) => connection.current());
  }

  /** 任何一条连接的样子变了、或者登记、撤掉了 host，就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 按契约生成调用代理，见 {@link ServiceProxy}。代理不绑定某台 host，每次调用写明 `hostId`。 */
  proxy<Contract extends ServiceContract>(contract: Contract): ServiceProxy<Contract> {
    return createServiceProxy(contract, {
      connectionOf: (hostId) => this.connectionOf(hostId),
      watch: (hostId, request, listener) => this.watchOn(hostId, request, listener),
    });
  }

  /**
   * 订在一台 host 上。还没有连接报过这个 hostId 时先挂着：页签恢复出来的对话知道 hostId，连接却要等 `welcome`
   * 才认得它。
   */
  private watchOn<Spec extends TopicSpec>(
    hostId: HostId,
    request: TopicRequest<Spec>,
    listener: TopicListener<Spec>,
  ): TopicHandle {
    const connection = this.connectionOf(hostId);
    if (connection !== undefined) {
      return connection.watch(request, listener);
    }
    let attached: TopicHandle | undefined;
    const waiting: WaitingWatch = {
      hostId,
      attach: (target) => {
        attached = target.watch(request, listener);
      },
    };
    this.waiting.add(waiting);
    return {
      cursor: () => attached?.cursor() ?? request.cursor,
      close: () => {
        this.waiting.delete(waiting);
        attached?.close();
      },
    };
  }

  private attachWaiting(): void {
    for (const waiting of this.waiting) {
      const connection = this.connectionOf(waiting.hostId);
      if (connection !== undefined) {
        this.waiting.delete(waiting);
        waiting.attach(connection);
      }
    }
  }

  /** 报这个 hostId 的连接：同一台 host 登记了几个地址时，优先在线的那条。 */
  private connectionOf(hostId: HostId): HostConnection | undefined {
    const matching = [...this.connections.values()].filter(
      (connection) => connection.current().hostId === hostId,
    );
    return matching.find((connection) => connection.current().state === 'online') ?? matching[0];
  }
}

declare module 'cordis' {
  interface Context {
    hosts: HostsService;
  }
}
