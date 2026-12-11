import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { servePluginFile } from '../plugins/plugin-files-route.ts';
import { describeError } from '../remote/errors.ts';
import { Connection, type ConnectionContext } from './connection.ts';
import { SocketLease } from './socket-lease.ts';

/** 服务要用到的 host 部件；心跳租约由服务自己建。 */
export type ServerContext = Omit<ConnectionContext, 'lease'>;

const LOOPBACK_HOST = '127.0.0.1';
// 路径照内部引擎（websocket-server.ts）
const SOCKET_PATH = '/ws';
const NOT_FOUND_STATUS = 404;
// 停止时等客户端回关闭帧的最长时间，过了直接掐断：不能让一个不读的客户端拖住 host 退出
const SHUTDOWN_GRACE_MS = 1_000;
// 照内部引擎 websocket/physical-socket.ts 的 APPLICATION_SOCKET_LEASE_CHECK_INTERVAL_MS
const LEASE_CHECK_INTERVAL_MS = 10_000;

function listenOn(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(new Error(`监听 ${LOOPBACK_HOST}:${port} 失败`, { cause: error }));
    };
    server.once('error', onError);
    server.listen(port, LOOPBACK_HOST, () => {
      server.off('error', onError);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('监听的地址不是 TCP 端口'));
        return;
      }
      resolve((address satisfies AddressInfo).port);
    });
  });
}

/**
 * host 的 WebSocket 服务：只听本机回环 `ws://127.0.0.1:<端口>/ws`，每条连接一个 {@link Connection}；同一个端口的
 * HTTP 只回插件文件 `/plugins/…`。
 * 服务变成不可用、或者撤掉时，关掉各连接上它的订阅；每 10 秒查一次心跳租约，到期的连接直接断开（照内部引擎
 * `websocket-server.ts` 的 `startApplicationSocketLeaseInterval`）。
 */
export class HostServer {
  private readonly context: ConnectionContext;
  private readonly connections = new Set<Connection>();
  private readonly httpServer: Server;
  private readonly socketServer: WebSocketServer;
  private readonly stopWatchingServices: () => void;
  private cancelLeaseCheck: () => void;

  constructor(serverContext: ServerContext) {
    const context: ConnectionContext = {
      ...serverContext,
      lease: new SocketLease<Connection>(serverContext.timers),
    };
    this.context = context;
    // 只回 `/plugins/` 下登记过的文件（设计第 10.5 节），别的路径照旧 404
    this.httpServer = createServer((request, response) => {
      servePluginFile(request, response, context.plugins.files).then(
        (isServed) => {
          if (!isServed) {
            response.writeHead(NOT_FOUND_STATUS).end();
          }
        },
        (error: unknown) => {
          context.logger.warn('回插件文件 %s 时出错：%s', request.url, describeError(error));
          response.destroy();
        },
      );
    });
    this.socketServer = new WebSocketServer({ server: this.httpServer, path: SOCKET_PATH });
    // ws 把 HTTP 服务的错误转发到这里；监听失败由 listen 报给调用方，这里只记日志，不让它变成没人接的异常
    this.socketServer.on('error', (error) => {
      context.logger.warn('WebSocket 服务出错：%s', describeError(error));
    });
    this.socketServer.on('connection', (socket) => {
      const connection = new Connection(socket, context);
      this.connections.add(connection);
      socket.once('close', () => this.connections.delete(connection));
    });
    this.stopWatchingServices = context.hub.onChange((serviceName) => {
      this.closeSubscriptionsIfUnavailable(serviceName);
    });
    this.cancelLeaseCheck = this.scheduleLeaseCheck();
  }

  /**
   * 开始监听；`port` 为 0 时用随机端口。
   * @returns 实际监听的端口
   * @throws 端口被占等监听失败时：不换端口
   */
  listen(port: number): Promise<number> {
    return listenOn(this.httpServer, port);
  }

  /** 撤掉所有订阅、以 1001 关掉所有连接，再关监听；不回关闭帧的连接过一会儿直接掐断。 */
  async close(): Promise<void> {
    this.stopWatchingServices();
    this.cancelLeaseCheck();
    const connections = [...this.connections];
    const cancelGrace = this.context.timers.schedule(() => {
      for (const connection of connections) {
        connection.terminate('host 停止时客户端没回关闭帧');
      }
    }, SHUTDOWN_GRACE_MS);
    await Promise.all(connections.map((connection) => connection.shutdown()));
    cancelGrace();
    await new Promise<void>((resolve) => {
      this.socketServer.close(() => resolve());
    });
    if (!this.httpServer.listening) {
      return;
    }
    // 普通 HTTP 请求留下的保活连接也关掉，不然 close 一直等
    this.httpServer.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      this.httpServer.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }

  private scheduleLeaseCheck(): () => void {
    return this.context.timers.schedule(() => {
      for (const connection of this.context.lease.listExpired()) {
        connection.terminate('心跳租约到期');
      }
      this.cancelLeaseCheck = this.scheduleLeaseCheck();
    }, LEASE_CHECK_INTERVAL_MS);
  }

  private closeSubscriptionsIfUnavailable(serviceName: string): void {
    const { hub } = this.context;
    if (hub.isAvailable(serviceName)) {
      return;
    }
    const reason = hub.statuses()[serviceName]?.reason;
    for (const connection of this.connections) {
      connection.closeSubscriptionsOf(serviceName, reason);
    }
  }
}
