/**
 * 引擎监听在哪：默认是引擎目录里的 unix socket，不占端口，也不会撞上用户自己的那个引擎的默认端口。
 * socket 路径有长度上限，目录太深时退回本机回环地址上一个空闲端口。
 */
import { createServer } from 'node:net';
import { join } from 'node:path';

/** 引擎的监听地址。 */
export type EngineListenAddress =
  | { readonly kind: 'unix'; readonly socketPath: string }
  | { readonly kind: 'tcp'; readonly host: string; readonly port: number };

const SOCKET_FILE_NAME = 'engine.sock';
// macOS 的 sockaddr_un.sun_path 是 104 字节，含结尾的 0
const MAX_SOCKET_PATH_BYTES = 103;
const LOOPBACK = '127.0.0.1';

/** socket 路径能不能放进 sockaddr_un。 */
export function fitsUnixSocket(socketPath: string): boolean {
  return Buffer.byteLength(socketPath, 'utf8') <= MAX_SOCKET_PATH_BYTES;
}

function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, LOOPBACK, () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/** 引擎目录里的 socket 该在哪（路径太长时不用它，见 {@link chooseListenAddress}）。 */
export function engineSocketPathOf(engineHome: string): string {
  return join(engineHome, SOCKET_FILE_NAME);
}

/** 按引擎目录选监听地址。 */
export async function chooseListenAddress(engineHome: string): Promise<EngineListenAddress> {
  const socketPath = engineSocketPathOf(engineHome);
  if (fitsUnixSocket(socketPath)) {
    return { kind: 'unix', socketPath };
  }
  return { kind: 'tcp', host: LOOPBACK, port: await findFreeLoopbackPort() };
}

/** 写进引擎配置 `daemon.listen` 的写法。 */
export function listenSetting(address: EngineListenAddress): string {
  return address.kind === 'unix' ? address.socketPath : `${address.host}:${address.port}`;
}

/** 客户端连它用的目标串。 */
export function connectionTarget(address: EngineListenAddress): string {
  return address.kind === 'unix'
    ? `unix://${address.socketPath}`
    : `tcp://${address.host}:${address.port}`;
}
