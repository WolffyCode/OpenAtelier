// 端到端里摆弄页面到测试 host 的那条套接字（需求 0269、0270）：还没握手、连着以后断了，都经 Playwright 的 routeWebSocket
import type { Page, WebSocketRoute } from '@playwright/test';

// 页面到测试 host 的套接字（host 的地址是 ws://127.0.0.1:<端口>/ws）
const HOST_SOCKET = /^ws:\/\/127\.0\.0\.1:\d+\/ws$/;

/**
 * 页面到 host 的连接先压着，回放行的函数：页面这边的套接字照样开着，发出的帧攒着；放行时再接上 host、补发攒着的，之后两边照转。
 * 放行之前页面跟 host 握不上手，跟 Mac 客户端刚打开、host 还在拉起时一样。
 */
export async function holdHostSocket(page: Page): Promise<() => void> {
  const gate = Promise.withResolvers<void>();
  await page.routeWebSocket(HOST_SOCKET, (socket) => {
    const held: (string | Buffer)[] = [];
    let server: WebSocketRoute | undefined;
    socket.onMessage((message) => {
      if (server === undefined) {
        held.push(message);
        return;
      }
      server.send(message);
    });
    void gate.promise.then(() => {
      const connected = socket.connectToServer();
      connected.onMessage((message) => socket.send(message));
      held.forEach((message) => connected.send(message));
      server = connected;
    });
  });
  return () => gate.resolve();
}

/**
 * 页面到测试 host 的连接经这里转：`cut` 断开这一条、之后来重连的都拒掉（跟 host 那头掉线一样，页面上本机 host 变成 offline）；
 * `restore` 放行，页面下一次重连就连上。要在页面打开之前调。
 */
export async function routeHostSocket(page: Page): Promise<{ cut(): void; restore(): void }> {
  let isCut = false;
  let current: WebSocketRoute | undefined;
  await page.routeWebSocket(HOST_SOCKET, (socket) => {
    if (isCut) {
      void socket.close();
      return;
    }
    current = socket;
    socket.connectToServer();
  });
  return {
    cut: () => {
      isCut = true;
      void current?.close();
    },
    restore: () => {
      isCut = false;
    },
  };
}
