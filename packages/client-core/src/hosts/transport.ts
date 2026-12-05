/** 一条传输上发生的事：连上了、收到一帧、断了（包括没连上）。 */
export interface TransportEvents {
  onOpen(): void;
  onMessage(text: string): void;
  /** 断了或者没连上；每条传输只调一次，之后不再有别的事。 */
  onClose(): void;
}

/** 一条到 host 的传输：连接层只经它收发文本帧，不知道底下是 WebSocket 还是别的。 */
export interface HostTransport {
  send(text: string): void;
  /** 主动关掉；之后照样会收到一次 `onClose`。 */
  close(): void;
}

/**
 * 开一条到 `address` 的传输。核心代码里没有 WebSocket 的类型，由入口（浏览器、Mac 客户端、Node 里的无头客户端）
 * 注入：一般用 {@link createWebSocketConnector} 包一下平台的 WebSocket，测试里换成内存里的假对端。
 */
export type TransportConnector = (address: string, events: TransportEvents) => HostTransport;

/**
 * 连接层用到的那一点 WebSocket：浏览器和 Node 24 的全局 `WebSocket` 都满足它。
 * 事件参数写成 `unknown`：平台各自的事件类型不一样，收到后再按需要的字段检查。
 */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (event: unknown) => void,
  ): void;
}

/** 平台的 WebSocket 构造函数，见 {@link WebSocketLike}。 */
export type WebSocketConstructorLike = new (url: string) => WebSocketLike;

function textOf(event: unknown): string | undefined {
  if (typeof event !== 'object' || event === null || !('data' in event)) {
    return undefined;
  }
  return typeof event.data === 'string' ? event.data : undefined;
}

/**
 * 用平台的 WebSocket 开传输。协议每帧一条 JSON 文本，二进制帧不是我们发的，直接丢掉。
 * `error` 之后平台总会再发 `close`，所以只在 `close` 时报断开。
 */
export function createWebSocketConnector(
  WebSocketClass: WebSocketConstructorLike,
): TransportConnector {
  return (address, events) => {
    const socket = new WebSocketClass(address);
    socket.addEventListener('open', () => events.onOpen());
    socket.addEventListener('message', (event) => {
      const text = textOf(event);
      if (text !== undefined) {
        events.onMessage(text);
      }
    });
    socket.addEventListener('close', () => events.onClose());
    return {
      send: (text) => socket.send(text),
      close: () => socket.close(),
    };
  };
}
