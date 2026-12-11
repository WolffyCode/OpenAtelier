// 插件文件同源转发的测试（需求 0242）：Mac 主进程、Vite 开发服务器、端到端的 page.route 三条转发都转给本机 host，
// 拿一台只记路径的假 host 核「路径原样转过去」
import { once } from 'node:events';
import { createServer } from 'node:http';

/** 假 host 对每个请求都回这段脚本。 */
export const RECORDED_SCRIPT = 'export const fromHost = true;\n';

/** 一台只记请求的假本机 host。 */
export interface RecordingHost {
  /** 本机 host 的地址写法：`ws://127.0.0.1:<端口>/ws`。 */
  readonly address: string;
  /** 收到的请求路径，原样（不解码），含查询串。 */
  readonly requested: readonly string[];
  close(): Promise<void>;
}

/** 起一台只记请求路径、都回 {@link RECORDED_SCRIPT} 的假本机 host。 */
export async function startRecordingHost(): Promise<RecordingHost> {
  const requested: string[] = [];
  const server = createServer((request, response) => {
    requested.push(request.url ?? '');
    response.setHeader('content-type', 'text/javascript');
    response.end(RECORDED_SCRIPT);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const listening = server.address();
  if (listening === null || typeof listening === 'string') {
    server.close();
    throw new Error('假 host 没在 TCP 端口上监听');
  }
  return {
    address: `ws://127.0.0.1:${String(listening.port)}/ws`,
    requested,
    close: async () => {
      server.close();
      await once(server, 'close');
    },
  };
}
