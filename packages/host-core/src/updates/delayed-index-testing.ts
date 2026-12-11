import { createServer, type ServerResponse } from 'node:http';
import { fetchBytes, redirectTargetOf } from './release-http.ts';

const OK = 200;
const REDIRECT = 302;
const NOT_FOUND = 404;

/** 真 HTTP 中转：保留假 GitHub 的跳转和签名字节，只把成功的附件响应扣到测试放行。 */
export async function delayedIndexSource(upstream: string) {
  const gate = Promise.withResolvers<void>();
  let pending = 0;
  let sent = 0;
  const reply = async (path: string, response: ServerResponse) => {
    const url = new URL(path, upstream).href;
    const request = { agent: undefined };
    if (path.includes('/latest/download/')) {
      const target = await redirectTargetOf(url, request);
      if (target === undefined) {
        response.writeHead(NOT_FOUND).end();
        return;
      }
      response.writeHead(REDIRECT, { location: target }).end();
      return;
    }
    const bytes = await fetchBytes(url, request);
    pending += 1;
    await gate.promise;
    response.writeHead(OK).end(bytes);
    sent += 1;
  };
  const server = createServer((request, response) => {
    void reply(request.url ?? '/', response).catch((error: unknown) => {
      response.destroy(error instanceof Error ? error : new Error(String(error)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('未取得测试服务端口');
  }
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    pending: () => pending,
    sent: () => sent,
    release: () => gate.resolve(),
    async close() {
      gate.resolve();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
