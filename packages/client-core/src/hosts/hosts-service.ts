import type { HostId, ServiceContract } from '@openatelier/protocol';
import { Service, type Context } from 'cordis';
import { createChangeNotifier } from '../notifier.ts';
import {
  HostConnection,
  type HostConnectionInfo,
  type HostConnectionOptions,
  type HostEndpoint,
} from './host-connection.ts';
import { createServiceProxy, type ServiceProxy } from './service-proxy.ts';

/**
 * 客户端到各台 host 的连接 `ctx.hosts`：每台 host 一条连接，后台的服务都经 {@link HostsService.proxy} 生成的代理调。
 * 叫 `hosts` 而不叫各个服务的名字：host 那边会往自己的 `Context` 上挂 `agents`、`workspaces` 这些服务的实现，
 * 客户端挂同名的东西会让两边的代码读起来分不清在哪一侧。
 */
export class HostsService extends Service {
  private readonly connections = new Map<HostId, HostConnection>();
  private readonly changes = createChangeNotifier();
  private readonly options: HostConnectionOptions;

  /** `options` 是每条连接共用的平台能力和客户端身份。 */
  constructor(ctx: Context, options: HostConnectionOptions) {
    super(ctx, 'hosts');
    this.options = options;
  }

  /**
   * 登记一台 host 并开始连；返回撤掉的函数（断开、不再重连）。登记是调用方 fiber 上的副作用，插件卸掉时自动撤掉。
   * @throws 这台 host 已经登记过时
   */
  add(endpoint: HostEndpoint): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.connections.has(endpoint.hostId)) {
        throw new Error(`host ${endpoint.hostId} 已经登记过了`);
      }
      const connection = new HostConnection(endpoint, this.options);
      const stopWatching = connection.subscribe(() => this.changes.notify());
      this.connections.set(endpoint.hostId, connection);
      connection.connect();
      this.changes.notify();
      return () => {
        stopWatching();
        connection.dispose();
        this.connections.delete(endpoint.hostId);
        this.changes.notify();
      };
    }, `ctx.hosts.add(${endpoint.hostId})`);
  }

  /** 一台 host 的连接此刻的样子；没登记时返回 `undefined`。 */
  get(hostId: HostId): HostConnectionInfo | undefined {
    return this.connections.get(hostId)?.current();
  }

  /** 所有登记了的 host，按登记的先后。 */
  list(): HostConnectionInfo[] {
    return [...this.connections.values()].map((connection) => connection.current());
  }

  /** 任何一条连接的样子变了、或者登记、撤掉了 host，就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 按契约生成调用代理，见 {@link ServiceProxy}。代理不绑定某台 host，每次调用写明 `hostId`。 */
  proxy<Contract extends ServiceContract>(contract: Contract): ServiceProxy<Contract> {
    return createServiceProxy(contract, (hostId) => this.connections.get(hostId));
  }
}

declare module 'cordis' {
  interface Context {
    hosts: HostsService;
  }
}
