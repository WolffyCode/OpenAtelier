import {
  agentsContract,
  fsContract,
  workspacesContract,
  type HostId,
  type ServiceContract,
  type TopicSpec,
} from '@openatelier/protocol';
import type {
  HostConnectionInfo,
  HostConnections,
  HostEndpoint,
  ServiceProxy,
  TopicHandle,
  TopicListener,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import { HostConnection, type HostConnectionOptions } from './host-connection.ts';
import { createServiceProxy } from './service-proxy.ts';
import type { TopicRequest } from './topic-subscriptions.ts';

/** 订在一台还没连上过的 host 上的订阅：等报这个 hostId 的连接出现了再接上去。 */
interface WaitingWatch {
  readonly hostId: HostId;
  attach(connection: HostConnection): void;
}

/**
 * 客户端到各台 host 的连接 `ctx.hosts` 的实现，接口见 sdk 的 `HostConnections`。装上时顺带提供常用的三个调用代理
 * `ctx.agents`、`ctx.workspaces`、`ctx.fs`，插件不用自己生成。
 */
export class HostsService extends Service implements HostConnections {
  private readonly connections = new Map<string, HostConnection>();
  private readonly changes = createChangeNotifier();
  private readonly waiting = new Set<WaitingWatch>();
  private readonly options: HostConnectionOptions;
  private readonly pageContractOf: (pluginId: string) => number | undefined;

  /** `options` 是每条连接共用的平台能力和客户端身份。 */
  constructor(ctx: Context, options: HostConnectionOptions) {
    super(ctx, 'hosts');
    this.options = options;
    this.pageContractOf = (id) =>
      ctx
        .get('installedPlugins')
        ?.list()
        .find((plugin) => plugin.id === id)?.contract;
    ctx.inject(['installedPlugins'], (scope) => {
      const refresh = () => this.connections.forEach((connection) => connection.pluginsChanged());
      scope.effect(() => scope.installedPlugins.subscribe(refresh), 'hosts.pagePlugins');
      refresh();
    });
    ctx.provide('agents', this.proxy(agentsContract));
    ctx.provide('workspaces', this.proxy(workspacesContract));
    ctx.provide('fs', this.proxy(fsContract));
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
      const connection = new HostConnection(endpoint, this.options, this.pageContractOf);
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

  /** 本机 host 的连接此刻的样子；没有时返回 `undefined`。 */
  local(): HostConnectionInfo | undefined {
    return this.list().find((info) => info.isLocal);
  }

  /** 断开、等着重连的连接马上重试；别的状态什么都不做。 */
  retryNow(address: string): void {
    this.connections.get(address)?.retryNow();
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
