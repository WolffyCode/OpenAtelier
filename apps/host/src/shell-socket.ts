// host.sock：给拉起 host 的一方（Mac 客户端的主进程、开发脚本）用的本机入口：接回已经在跑的 host 时登记凭据；
// 装软件更新前后问检查器（需求 0225、0226）；换包前关上、打开插件的操作队列（需求 0258）。窗口和页面开着沙箱，连不了 Unix socket，所以这几样页面调不到，
// 它们只能走 WebSocket 的那个端口（技术方案第 5.3 节）。
import { chmod, unlink } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { AppInstallChecker, PluginSwapHold } from '@openatelier/host-core';
import { appInstallResultSchema } from '@openatelier/protocol';
import { z } from 'zod';

/** 套接字在数据目录里的名字。 */
export const SHELL_SOCKET_NAME = 'host.sock';
/** 登记窗口凭据：`POST`，正文 `{ "credential": "…" }`，回 204。 */
export const WINDOW_CREDENTIALS_PATH = '/window-credentials';
/** 装之前再问一次能不能装：`POST`，正文 `{ "version": "…" }`，回 200 和 `InstallConfirmation`。 */
export const CONFIRM_INSTALL_PATH = '/app-update/confirm-install';
/** 交上换包结果：`POST`，正文就是 `swap-result.json`（`AppInstallResult`），回 204。 */
export const INSTALL_RESULT_PATH = '/app-update/install-result';
/** 软件换包前关上插件队列（`holdPlugins`）：`POST`，不要正文，回 200 和 `{ answer }`（protocol 的 `pluginHoldReplySchema`）。 */
export const PLUGIN_HOLD_PATH = '/plugins/hold';
/** 决定不换包了，打开插件队列（`releasePlugins`）：`POST`，不要正文，回 204。 */
export const PLUGIN_RELEASE_PATH = '/plugins/release';

const MAX_BODY_BYTES = 4096;
const PRIVATE_FILE_MODE = 0o600;
const OK = 200;
const NO_CONTENT = 204;
const BAD_REQUEST = 400;
const NOT_FOUND = 404;
const PAYLOAD_TOO_LARGE = 413;
const INTERNAL_ERROR = 500;

const credentialBodySchema = z.object({ credential: z.string() });
const confirmInstallBodySchema = z.object({ version: z.string() });

/** host.sock 背后由 host 接的事。 */
export interface ShellSocketHandlers {
  /** 认一份窗口凭据；凭据不对（太短）就抛错。 */
  readonly allowWindowCredential: (credential: string) => void;
  /** 软件更新的检查器（需求 0225）；没有时那两条路由回 404。 */
  readonly appUpdate: AppInstallChecker | undefined;
  /** 插件的操作队列（需求 0258）：关上不等，有正在换的回 `busy`。 */
  readonly pluginSwaps: PluginSwapHold;
}

/** 在监听的 `host.sock`。 */
export interface ShellSocket {
  readonly path: string;
  /** 不再接新的连接，删掉套接字文件。 */
  close(): Promise<void>;
}

interface Reply {
  readonly status: number;
  readonly body?: unknown;
}

type Route = (body: string) => Reply | Promise<Reply>;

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

function parseBody<T>(text: string, schema: z.ZodType<T>): T | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // 不是 JSON 跟格式不对一样，由调用方回 400
    return undefined;
  }
}

function allowCredential(text: string, handlers: ShellSocketHandlers): Reply {
  const body = parseBody(text, credentialBodySchema);
  if (body === undefined) {
    return { status: BAD_REQUEST };
  }
  try {
    handlers.allowWindowCredential(body.credential);
  } catch {
    // 太短之类：是请求方的错，回 400 就够了，原因不往外说
    return { status: BAD_REQUEST };
  }
  return { status: NO_CONTENT };
}

async function confirmInstall(text: string, appUpdate: AppInstallChecker): Promise<Reply> {
  const body = parseBody(text, confirmInstallBodySchema);
  if (body === undefined) {
    return { status: BAD_REQUEST };
  }
  return { status: OK, body: await appUpdate.confirmInstall(body.version) };
}

async function recordInstallResult(text: string, appUpdate: AppInstallChecker): Promise<Reply> {
  const result = parseBody(text, appInstallResultSchema);
  if (result === undefined) {
    return { status: BAD_REQUEST };
  }
  await appUpdate.recordInstallResult(result);
  return { status: NO_CONTENT };
}

/** 这个请求由谁接；没有这条路由（或者没有检查器）是 undefined。 */
function routeOf(request: IncomingMessage, handlers: ShellSocketHandlers): Route | undefined {
  if (request.method !== 'POST') {
    return undefined;
  }
  if (request.url === WINDOW_CREDENTIALS_PATH) {
    return (text) => allowCredential(text, handlers);
  }
  if (request.url === PLUGIN_HOLD_PATH) {
    return () => ({ status: OK, body: { answer: handlers.pluginSwaps.holdForAppSwap() } });
  }
  if (request.url === PLUGIN_RELEASE_PATH) {
    return () => {
      handlers.pluginSwaps.release();
      return { status: NO_CONTENT };
    };
  }
  const { appUpdate } = handlers;
  if (appUpdate === undefined) {
    return undefined;
  }
  if (request.url === CONFIRM_INSTALL_PATH) {
    return (text) => confirmInstall(text, appUpdate);
  }
  if (request.url === INSTALL_RESULT_PATH) {
    return (text) => recordInstallResult(text, appUpdate);
  }
  return undefined;
}

async function handle(request: IncomingMessage, handlers: ShellSocketHandlers): Promise<Reply> {
  const route = routeOf(request, handlers);
  if (route === undefined) {
    return { status: NOT_FOUND };
  }
  let text: string;
  try {
    text = await readBody(request);
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      return { status: PAYLOAD_TOO_LARGE };
    }
    throw error;
  }
  return route(text);
}

function respond(response: ServerResponse, reply: Reply): void {
  response.statusCode = reply.status;
  if (reply.body === undefined) {
    response.end();
    return;
  }
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(reply.body));
}

/**
 * 在 `<数据目录>/host.sock` 上监听，路由见上面几个路径常量。套接字 0600，数据目录本来就是 0700，别的用户连不上。
 * 同一个用户的进程都能调，host 还验不了对方是不是带我们签名的应用（需求 0037 记为已知缺口）。
 * 调用方拿着 host 的锁，套接字文件要是还在，就是上一个 host 没来得及删的，先删掉。
 * @throws 监听不了时（比如路径超过系统对 Unix socket 的长度限制）
 */
export async function listenShellSocket(
  home: string,
  handlers: ShellSocketHandlers,
): Promise<ShellSocket> {
  const path = join(home, SHELL_SOCKET_NAME);
  await unlink(path).catch((error: unknown) => {
    if (!hasErrorCode(error, 'ENOENT')) {
      throw error;
    }
  });
  const server = createServer((request, response) => {
    handle(request, handlers).then(
      (reply) => respond(response, reply),
      // 检查器自己出了错：回 500，调用方当「拿不到」处理
      () => respond(response, { status: INTERNAL_ERROR }),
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
