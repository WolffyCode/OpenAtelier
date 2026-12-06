import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

/** 客户端和 host 之间一个能掐断的 TCP 转发，用来造「网络断了一会儿」。 */
export interface Relay {
  /** 连 host 时用的地址：`ws://127.0.0.1:<转发的端口>/ws`。 */
  readonly url: string;
  /** 掐断正连着的所有连接；恢复之前新来的连接一律直接关掉，保证客户端真的漏掉一段推送。 */
  cut(): void;
  /** 恢复：之后的连接照常转发。 */
  restore(): void;
  close(): Promise<void>;
}

const LOOPBACK = '127.0.0.1';

/** 在本机回环地址的随机端口上起一个转发，转到 `targetPort`。 */
export async function startRelay(targetPort: number): Promise<Relay> {
  const sockets = new Set<Socket>();
  let isCut = false;
  const server = createServer((incoming) => {
    if (isCut) {
      incoming.destroy();
      return;
    }
    const outgoing = connect(targetPort, LOOPBACK);
    const pair = [incoming, outgoing];
    const drop = () => {
      for (const socket of pair) {
        socket.destroy();
        sockets.delete(socket);
      }
    };
    for (const socket of pair) {
      sockets.add(socket);
      socket.on('error', drop);
      socket.on('close', drop);
    }
    incoming.pipe(outgoing);
    outgoing.pipe(incoming);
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
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
    },
    restore() {
      isCut = false;
    },
    close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
