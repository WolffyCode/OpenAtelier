// host.sock：给拉起 host 的一方（Mac 客户端的主进程、开发脚本）用的本机入口：接回已经在跑的 host 时登记凭据；
// 装软件更新前后问检查器（需求 0225、0226）；换包前关上、打开插件的操作队列（需求 0258）；报窗口的画布可疑（需求 0265）。窗口和页面开着沙箱，连不了 Unix socket，所以这几样页面调不到，
// 它们只能走 WebSocket 的那个端口（技术方案第 5.3 节）。
//
// 路径是定长的（需求 0262）：Unix 套接字的路径有硬上限（macOS 103 字节），放在数据目录里的话，数据目录带中文、在外置卷上、
// 在测试的临时目录里套几层就会超，host 最后一步 listen EINVAL、整个起不来。所以放在每个用户一个的私有短目录里，文件名取数据目录
// 真实路径的哈希，跟数据目录多长无关
import { createHash } from 'node:crypto';
import { realpathSync, statSync, unlinkSync, type Stats } from 'node:fs';
import { chmod, lstat, mkdir, stat, unlink } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import type { AppInstallChecker, PluginSwapHold } from '@openatelier/host-core';
import {
  appInstallResultSchema,
  uiSuspectRequestSchema,
  type UiSuspectRequest,
} from '@openatelier/protocol';
import { z } from 'zod';

// 写死 /tmp，不用 os.tmpdir()：macOS 上后者是 /var/folders/<2>/<28>/T/，本身就快 50 字节，还跟着 TMPDIR 变
const SOCKET_ROOT = '/tmp';
const SOCKET_DIRECTORY_PREFIX = 'openatelier-';
const HOME_HASH_LENGTH = 16;
// macOS 的 sockaddr_un.sun_path 是 104 字节，含结尾的 0（Linux 108）；按 UTF-8 算
const MAX_SOCKET_PATH_BYTES = 103;
const PRIVATE_DIRECTORY_MODE = 0o700;
const GROUP_AND_OTHER_BITS = 0o077;
// /tmp 里的文件可能被系统清理：隔这么久（10 分钟）核一次套接字文件还在不在，不在就重开
const RECHECK_INTERVAL_MS = 600_000;
// 报错里把权限写成 755 这种八进制
const PERMISSION_BITS = 0o777;
const OCTAL_RADIX = 8;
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
/**
 * 这个窗口的画布可疑（需求 0265）：`POST`，正文是 protocol 的 `UiSuspectRequest`，回 200 和 `{ reload }`：要不要整页重载
 * 这个窗口。
 */
export const UI_SUSPECT_PATH = '/plugins/ui-suspect';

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
  /** 这个窗口的画布可疑（需求 0265），回要不要整页重载。 */
  readonly noteUiSuspect: (
    windowId: string,
    reason: UiSuspectRequest['reason'],
  ) => Promise<boolean>;
}

/** 在监听的 `host.sock`。 */
export interface ShellSocket {
  readonly path: string;
  /** 不再接新的连接；套接字文件随之删掉（Node 关 Unix 套接字的监听时自己删）。 */
  close(): Promise<void>;
  /**
   * 来不及好好关（停太久要强行退出）时同步删掉套接字文件，只删自己开的那个：套接字放在大家共用的私有目录里，数据目录又多半是临时
   * 的，不删就一直攒着（需求 0262）。
   */
  discardFileNow(): void;
}

/** 监听时除了路由还要的：写日志的地方（host 的 logger）；核套接字文件还在不在的间隔（测试改短）。 */
export interface ShellSocketOptions {
  readonly logger: {
    info(format: string, ...params: unknown[]): void;
    warn(format: string, ...params: unknown[]): void;
  };
  readonly recheckIntervalMs?: number;
}

function currentUid(): number {
  const uid = process.getuid?.();
  if (uid === undefined) {
    throw new Error('这个平台拿不到用户 id，开不了 host.sock');
  }
  return uid;
}

/**
 * 一个数据目录的 `host.sock` 在哪：`/tmp/openatelier-<uid>/oa-<数据目录真实路径 sha256 的前 16 位>.sock`，45 字节上下，跟数据目录
 * 多长无关；同一个数据目录换种写法（符号链接、`..`、大小写不敏感的盘上换了大小写）算出来是同一个。只在这里算，host 监听、主进程
 * （经启动器）连都调它。
 * @throws 数据目录不在（真实路径算不出）时
 */
export function shellSocketPathOf(home: string): string {
  // 用系统的 realpath：JS 版不把大小写规范成盘上的写法，macOS 默认大小写不敏感，同一个目录大小写不同的两种写法会算出两个
  const hash = createHash('sha256').update(realpathSync.native(home)).digest('hex');
  const directory = join(SOCKET_ROOT, `${SOCKET_DIRECTORY_PREFIX}${String(currentUid())}`);
  return join(directory, `oa-${hash.slice(0, HOME_HASH_LENGTH)}.sock`);
}

/**
 * 备好放套接字的私有目录：不在就建成 0700；在的话核它是目录、不是符号链接、属主是 `ownerUid`、组和其他人没有任何权限。核不过就
 * 抛错写明哪一条，不去改它：可能是别的用户抢先放的，改了等于把套接字交给它。
 * @throws 核不过、建不了时
 */
export async function preparePrivateDirectory(directory: string, ownerUid: number): Promise<void> {
  await mkdir(directory, { mode: PRIVATE_DIRECTORY_MODE }).catch((error: unknown) => {
    if (!hasErrorCode(error, 'EEXIST')) {
      throw error;
    }
  });
  const found = await lstat(directory);
  const refuse = (why: string): Error =>
    new Error(
      `放 host.sock 的目录 ${directory} ${why}，不能用；确认没有别人在用以后删掉它再开软件`,
    );
  if (found.isSymbolicLink()) {
    throw refuse('是个符号链接');
  }
  if (!found.isDirectory()) {
    throw refuse('不是目录');
  }
  if (found.uid !== ownerUid) {
    throw refuse(`的属主是别的用户（uid ${String(found.uid)}）`);
  }
  if ((found.mode & GROUP_AND_OTHER_BITS) !== 0) {
    throw refuse(
      `的权限是 ${(found.mode & PERMISSION_BITS).toString(OCTAL_RADIX)}，组和其他人也能进`,
    );
  }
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

async function noteUiSuspect(text: string, handlers: ShellSocketHandlers): Promise<Reply> {
  const body = parseBody(text, uiSuspectRequestSchema);
  if (body === undefined) {
    return { status: BAD_REQUEST };
  }
  return { status: OK, body: { reload: await handlers.noteUiSuspect(body.windowId, body.reason) } };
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
  if (request.url === UI_SUSPECT_PATH) {
    return (text) => noteUiSuspect(text, handlers);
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
 * 备好这个数据目录的 `host.sock` 路径：核长度、备好私有目录（{@link preparePrivateDirectory}），回路径。host 监听前调它；主进程的
 * 测试冒充 host.sock 时也调它，目录的规矩只在这里一份。
 * @throws 路径超长、私有目录核不过、数据目录不在时，写明原因
 */
export async function prepareShellSocketPath(home: string): Promise<string> {
  const path = shellSocketPathOf(home);
  const length = Buffer.byteLength(path);
  if (length > MAX_SOCKET_PATH_BYTES) {
    throw new Error(
      `host.sock 的路径 ${path} 有 ${String(length)} 字节，超过系统上限 ${String(MAX_SOCKET_PATH_BYTES)} 字节`,
    );
  }
  await preparePrivateDirectory(dirname(path), currentUid());
  return path;
}

// 同步看一眼文件在不在（强行退出前用，等不了异步）
function statIfAny(path: string): Stats | undefined {
  try {
    return statSync(path);
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return undefined;
    }
    throw error;
  }
}

// 在 path 上开监听，套接字 0600；上一个 host 没来得及删的同名文件先删掉。失败时写明路径和原因
async function listenAt(server: Server, path: string): Promise<void> {
  await unlink(path).catch((error: unknown) => {
    if (!hasErrorCode(error, 'ENOENT')) {
      throw error;
    }
  });
  await new Promise<void>((resolve, reject) => {
    const fail = (error: Error): void => {
      reject(new Error(`在 ${path} 上开 host.sock 失败：${error.message}`, { cause: error }));
    };
    server.once('error', fail);
    server.listen(path, () => {
      server.off('error', fail);
      resolve();
    });
  });
  await chmod(path, PRIVATE_FILE_MODE);
}

function closeServer(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  // 拉起方的连接可能还开着（keep-alive），不等它们自己断
  server.closeAllConnections();
  return closed;
}

/**
 * 在这个数据目录的 `host.sock`（{@link shellSocketPathOf}）上监听，路由见上面几个路径常量。私有目录 0700、套接字 0600，别的用户
 * 连不上；同一个用户的进程都能调，host 还验不了对方是不是带我们签名的应用（需求 0037 记为已知缺口）。调用方拿着 host 的锁，同名
 * 的套接字文件要是还在，就是上一个 host 没来得及删的，先删掉。每隔一阵核一次文件还在不在（`/tmp` 会被系统清理），不在就重开。
 * @throws 开不了时，写明路径和原因（路径超长、私有目录核不过、listen 失败）
 */
export async function listenShellSocket(
  home: string,
  handlers: ShellSocketHandlers,
  options: ShellSocketOptions,
): Promise<ShellSocket> {
  const path = await prepareShellSocketPath(home);
  const server = createServer((request, response) => {
    handle(request, handlers).then(
      (reply) => respond(response, reply),
      // 检查器自己出了错：回 500，调用方当「拿不到」处理
      () => respond(response, { status: INTERNAL_ERROR }),
    );
  });
  await listenAt(server, path);
  let listened = await stat(path);
  options.logger.info('host.sock 在 %s（数据目录 %s）', path, home);
  let isClosed = false;
  let rechecking: Promise<void> = Promise.resolve();
  const recheck = async (): Promise<void> => {
    const now = await stat(path).catch(() => undefined);
    const isSame = now !== undefined && now.ino === listened.ino && now.dev === listened.dev;
    if (isSame || isClosed) {
      return;
    }
    options.logger.warn('host.sock %s 不见了（可能被系统清理了），重开一次', path);
    await closeServer(server);
    await prepareShellSocketPath(home);
    await listenAt(server, path);
    listened = await stat(path);
  };
  const timer = setInterval(() => {
    rechecking = rechecking.then(recheck).catch((error: unknown) => {
      options.logger.warn('host.sock %s 重开失败，下次再试：%s', path, String(error));
    });
  }, options.recheckIntervalMs ?? RECHECK_INTERVAL_MS);
  timer.unref();
  return {
    path,
    async close() {
      isClosed = true;
      clearInterval(timer);
      await rechecking;
      await closeServer(server);
    },
    discardFileNow() {
      const now = statIfAny(path);
      const isMine = now !== undefined && now.ino === listened.ino && now.dev === listened.dev;
      if (isMine) {
        unlinkSync(path);
      }
    },
  };
}
