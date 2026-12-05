import { expect, test, vi } from 'vitest';
import { createWebSocketConnector, type WebSocketLike } from './transport.ts';

type Listener = (event: unknown) => void;

class FakeWebSocket implements WebSocketLike {
  static last: FakeWebSocket | undefined;
  readonly url: string;
  readonly sent: string[] = [];
  readonly listeners = new Map<string, Listener[]>();
  isClosed = false;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.last = this;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.isClosed = true;
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  fire(type: string, event: unknown): void {
    this.listeners.get(type)?.forEach((listener) => listener(event));
  }
}

test('用平台的 WebSocket 开传输：文本帧交上去，二进制帧丢掉，关闭时报断开', () => {
  const events = {
    onOpen: vi.fn<() => void>(),
    onMessage: vi.fn<(text: string) => void>(),
    onClose: vi.fn<() => void>(),
  };
  const transport = createWebSocketConnector(FakeWebSocket)('ws://host.test/ws', events);
  const socket = FakeWebSocket.last;
  expect(socket?.url).toBe('ws://host.test/ws');
  socket?.fire('open', {});
  socket?.fire('message', { data: '{"t":"pong","at":1}' });
  socket?.fire('message', { data: new ArrayBuffer(1) });
  socket?.fire('message', null);
  socket?.fire('close', {});
  transport.send('hi');
  transport.close();
  expect(events.onOpen).toHaveBeenCalledOnce();
  expect(events.onMessage.mock.calls).toEqual([['{"t":"pong","at":1}']]);
  expect(events.onClose).toHaveBeenCalledOnce();
  expect(socket?.sent).toEqual(['hi']);
  expect(socket?.isClosed).toBe(true);
});
