import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { expect, onTestFinished, test } from 'vitest';
import { startRelay } from './relay.ts';

const LOOPBACK = '127.0.0.1';
const PING = 'ping';
const PAYLOAD = 'payload';

/** 一个记下连上来的套接字和收到的字的 TCP 服务端，当 host。 */
async function fakeHost(): Promise<{ port: number; sockets: Socket[]; received: () => string }> {
  const sockets: Socket[] = [];
  let received = '';
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('data', (chunk) => {
      received += chunk.toString();
    });
  });
  server.listen(0, LOOPBACK);
  await once(server, 'listening');
  onTestFinished(() => {
    sockets.forEach((socket) => socket.destroy());
    server.close();
  });
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('假 host 没拿到 TCP 端口');
  }
  return { port: address.port, sockets, received: () => received };
}

test('停住以后 host 那头发的客户端收不到，客户端发的照常送到；恢复后积着的全部送到（需求 0121）', async () => {
  const host = await fakeHost();
  const relay = await startRelay(host.port);
  onTestFinished(() => relay.close());
  const client = connect(Number(new URL(relay.url).port), LOOPBACK);
  onTestFinished(() => {
    client.destroy();
  });
  let clientReceived = '';
  client.on('data', (chunk) => {
    clientReceived += chunk.toString();
  });
  await expect.poll(() => host.sockets.length).toBe(1);
  const [hostSide] = host.sockets;
  relay.stall();
  hostSide?.write(PAYLOAD);
  // host 先发、客户端后发：客户端发的已经穿过转发到了 host，host 先发的却还没到客户端，才说明是停住了
  client.write(PING);
  await expect.poll(host.received).toBe(PING);
  expect(clientReceived).toBe('');
  relay.restore();
  await expect.poll(() => clientReceived).toBe(PAYLOAD);
});
