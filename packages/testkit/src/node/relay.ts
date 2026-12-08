import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

/** 客户端和 host 之间一个能掐断、能停住的 TCP 转发，用来造「网络断了一会儿」「客户端读不过来」。 */
export interface Relay {
  /** 连 host 时用的地址：`ws://127.0.0.1:<转发的端口>/ws`。 */
  readonly url: string;
  /** 掐断正连着的所有连接；恢复之前新来的连接一律直接关掉，保证客户端真的漏掉一段推送。 */
  cut(): void;
  /**
   * 停住正连着的所有连接：不再从 host 那头读，host 发的都积在 host 那边，跟客户端读得多快无关；
   * 客户端往 host 发的照常送过去。host 那头断开了，转发要等 {@link Relay.restore} 接着读才看得到。
   */
  stall(): void;
  /** 恢复：停住的连接接着转发，之后的连接照常转发。 */
  restore(): void;
  close(): Promise<void>;
}

const LOOPBACK = '127.0.0.1';

/** 正在转发的连接：每条是客户端那头和 host 那头一对套接字。 */
class RelayedConnections {
  private readonly clientSideOf = new Map<Socket, Socket>();
  // 停住的 host 那头，恢复时只把它们接回去
  private readonly stalled = new Set<Socket>();

  /** 把刚连上的客户端转到 host；任何一头出错或关了，两头一起关。 */
  forward(clientSide: Socket, targetPort: number): void {
    const hostSide = connect(targetPort, LOOPBACK);
    const drop = () => {
      clientSide.destroy();
      hostSide.destroy();
      this.clientSideOf.delete(hostSide);
      this.stalled.delete(hostSide);
    };
    for (const socket of [clientSide, hostSide]) {
      socket.on('error', drop);
      socket.on('close', drop);
    }
    this.clientSideOf.set(hostSide, clientSide);
    clientSide.pipe(hostSide);
    hostSide.pipe(clientSide);
  }

  destroyAll(): void {
    for (const [hostSide, clientSide] of this.clientSideOf) {
      clientSide.destroy();
      hostSide.destroy();
    }
    this.clientSideOf.clear();
    this.stalled.clear();
  }

  stall(): void {
    // 先拆掉转发再停：不拆的话客户端那头一 drain，pipe 会自己把 host 那头又放开
    for (const [hostSide, clientSide] of this.clientSideOf) {
      hostSide.unpipe(clientSide);
      hostSide.pause();
      this.stalled.add(hostSide);
    }
  }

  resume(): void {
    for (const hostSide of this.stalled) {
      const clientSide = this.clientSideOf.get(hostSide);
      if (clientSide !== undefined) {
        hostSide.pipe(clientSide);
      }
    }
    this.stalled.clear();
  }
}

/** 在本机回环地址的随机端口上起一个转发，转到 `targetPort`。 */
export async function startRelay(targetPort: number): Promise<Relay> {
  const connections = new RelayedConnections();
  let isCut = false;
  const server = createServer((incoming) => {
    if (isCut) {
      incoming.destroy();
      return;
    }
    connections.forward(incoming, targetPort);
  });
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('转发没拿到 TCP 端口');
  }
  return {
    url: `ws://${LOOPBACK}:${address.port}/ws`,
    cut() {
      isCut = true;
      connections.destroyAll();
    },
    stall() {
      connections.stall();
    },
    restore() {
      isCut = false;
      connections.resume();
    },
    close() {
      connections.destroyAll();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
