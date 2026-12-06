// host.sock：给拉起 host 的一方（Mac 客户端的主进程、开发脚本）用的本机入口，接回已经在跑的 host 时经它登记凭据。
// 窗口和页面开着沙箱，连不了 Unix socket，所以它们只能走 WebSocket 的那个端口（技术方案第 5.3 节）。
import { chmod, unlink } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';

/** 套接字在数据目录里的名字。 */
export const SHELL_SOCKET_NAME = 'host.sock';
/** 登记窗口凭据：`POST`，正文 `{ "credential": "…" }`。 */
export const WINDOW_CREDENTIALS_PATH = '/window-credentials';

const MAX_BODY_BYTES = 4096;
const PRIVATE_FILE_MODE = 0o600;
const NO_CONTENT = 204;
const BAD_REQUEST = 400;
const NOT_FOUND = 404;
const PAYLOAD_TOO_LARGE = 413;

/** 在监听的 `host.sock`。 */
export interface ShellSocket {
  readonly path: string;
  /** 不再接新的连接，删掉套接字文件。 */
  close(): Promise<void>;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && Reflect.get(error, 'code') === code;
}

class BodyTooLarge extends Error {}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new BodyTooLarge();
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function credentialIn(body: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    const credential: unknown =
      typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'credential') : undefined;
    return typeof credential === 'string' ? credential : undefined;
  } catch {
    // 不是 JSON 跟没给凭据一样，由调用方回 400
    return undefined;
  }
}

// 只认一种请求：登记窗口凭据。凭据不对（缺、太短）回 400，`allow` 报的原因不往外说
async function handle(
  request: IncomingMessage,
  allow: (credential: string) => void,
): Promise<number> {
  const isCredentialRequest = request.method === 'POST' && request.url === WINDOW_CREDENTIALS_PATH;
  if (!isCredentialRequest) {
    return NOT_FOUND;
  }
  let body: string;
  try {
    body = await readBody(request);
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      return PAYLOAD_TOO_LARGE;
    }
    throw error;
  }
  const credential = credentialIn(body);
  if (credential === undefined) {
    return BAD_REQUEST;
  }
  try {
    allow(credential);
  } catch {
    // 太短之类：是请求方的错，回 400 就够了
    return BAD_REQUEST;
  }
  return NO_CONTENT;
}

function respond(response: ServerResponse, status: number): void {
  response.statusCode = status;
  response.end();
}

/**
 * 在 `<数据目录>/host.sock` 上监听：`POST /window-credentials` 经 `allow` 认一份窗口凭据，回 204。套接字 0600，数据目录本来就是
 * 0700，别的用户连不上。同一个用户的进程都能登记，host 还验不了对方是不是带我们签名的应用（需求 0037 记为已知缺口）。
 * 调用方拿着 host 的锁，套接字文件要是还在，就是上一个 host 没来得及删的，先删掉。
 * @throws 监听不了时（比如路径超过系统对 Unix socket 的长度限制）
 */
export async function listenShellSocket(
  home: string,
  allow: (credential: string) => void,
): Promise<ShellSocket> {
  const path = join(home, SHELL_SOCKET_NAME);
  await unlink(path).catch((error: unknown) => {
    if (!hasErrorCode(error, 'ENOENT')) {
      throw error;
    }
  });
  const server = createServer((request, response) => {
    handle(request, allow).then(
      (status) => respond(response, status),
      () => respond(response, BAD_REQUEST),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
  await chmod(path, PRIVATE_FILE_MODE);
  return {
    path,
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      // 拉起方的连接可能还开着（keep-alive），不等它们自己断
      server.closeAllConnections();
      await closed;
      await unlink(path).catch((error: unknown) => {
        // 已经被删了（比如数据目录整个没了）就算了
        if (!hasErrorCode(error, 'ENOENT')) {
          throw error;
        }
      });
    },
  };
}
