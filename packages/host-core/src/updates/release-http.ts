import { createWriteStream, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { RELEASE_REPOSITORY } from '@openatelier/protocol';

/**
 * 从 GitHub Release 拿东西（需求 0225）：只走 github.com 的网页下载（跳转到附件存储），不调 api.github.com——
 * 未登录每个 IP 每小时 60 次，代理出口是很多人共用的。代理只配在这几个请求上（`https.Agent` 的 `proxyEnv`），
 * 不设全局的 `HTTPS_PROXY`，免得改变内部引擎和 agent 的网络行为。
 */

/** 这台机器在总清单 `files` 里的键（`<平台>-<架构>`）：软件包、带原生模块的插件包都按它分。 */
export const HOST_PLATFORM = `${process.platform}-${process.arch}`;

/** release 里一个附件的下载地址：github.com 的网页下载，不经 API。 */
export function releaseAssetUrl(baseUrl: string, tag: string, fileName: string): string {
  return `${baseUrl}/${RELEASE_REPOSITORY}/releases/download/${tag}/${fileName}`;
}

/**
 * 插件和软件从哪来，写给人看（需求 0300）：「界面插件」市场最下面「插件从哪来：github.com/WolffyCode/OpenAtelier」。去掉协议，
 * 留站点和仓库；测试换成本机的假服务时写的是那个地址。
 */
export function releaseSourceOf(baseUrl: string): string {
  return `${new URL(baseUrl).host}/${RELEASE_REPOSITORY}`;
}

/** 服务器回了不对的状态码：带上状态码，让读的一方分得清「连不上」和「连上了但回的不对」。 */
export class ReleaseStatusError extends Error {
  readonly status: number;

  constructor(url: string, status: number) {
    super(`${url} 回了 ${String(status)}`);
    this.name = 'ReleaseStatusError';
    this.status = status;
  }
}

const MAX_REDIRECTS = 5;
const OK = 200;
const PARTIAL_CONTENT = 206;
const REDIRECT_MIN = 300;
const REDIRECT_MAX = 399;
const RANGE_NOT_SATISFIABLE = 416;
const DEFAULT_TIMEOUT_MS = 30_000;

/** 发请求要的：代理（`http://host:port`，没有就直连）和取消信号。 */
export interface ReleaseRequest {
  readonly agent: HttpsAgent | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** 走代理的连接：只给更新这几个请求用。没有代理就是 undefined（直连）。 */
export function releaseAgentOf(proxy: string | undefined): HttpsAgent | undefined {
  if (proxy === undefined) {
    return undefined;
  }
  return new HttpsAgent({ keepAlive: true, proxyEnv: { HTTPS_PROXY: proxy, HTTP_PROXY: proxy } });
}

function isRedirect(status: number | undefined): boolean {
  return status !== undefined && status >= REDIRECT_MIN && status <= REDIRECT_MAX;
}

function send(
  url: string,
  request: ReleaseRequest,
  headers: Readonly<Record<string, string>> = {},
): Promise<IncomingMessage> {
  const isHttps = url.startsWith('https:');
  return new Promise((resolve, reject) => {
    const options = { headers, signal: request.signal, timeout: DEFAULT_TIMEOUT_MS };
    const sent = isHttps
      ? httpsRequest(
          url,
          { ...options, ...(request.agent === undefined ? {} : { agent: request.agent }) },
          resolve,
        )
      : httpRequest(url, options, resolve);
    sent.on('timeout', () =>
      sent.destroy(new Error(`${String(DEFAULT_TIMEOUT_MS)} 毫秒没有回应：${url}`)),
    );
    sent.on('error', reject);
    sent.end();
  });
}

/** 清单、签名这类小文件最多读这么多（16 MiB）：对面发个没完的就停下，不把内存吃光。 */
const SMALL_FILE_MAX_BYTES = 16_777_216;

function readAll(response: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > SMALL_FILE_MAX_BYTES) {
        response.destroy(new Error(`超过 ${String(SMALL_FILE_MAX_BYTES)} 字节，不像是清单`));
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', () => resolve(Buffer.concat(chunks)));
    response.on('error', reject);
  });
}

/**
 * 请求一个地址、不跟跳转，给出跳到哪（`Location`，已经按原地址补全）。不是跳转就是 undefined。
 * 用来认准「latest 现在指的是哪一条 release」。
 */
export async function redirectTargetOf(
  url: string,
  request: ReleaseRequest,
): Promise<string | undefined> {
  const response = await send(url, request);
  response.resume();
  const location = response.headers.location;
  return isRedirect(response.statusCode) && location !== undefined
    ? new URL(location, url).href
    : undefined;
}

/** 跟着跳转请求，直到拿到不是跳转的回应。 */
async function follow(
  url: string,
  request: ReleaseRequest,
  headers: Readonly<Record<string, string>> = {},
): Promise<IncomingMessage> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await send(current, request, headers);
    const location = response.headers.location;
    if (!isRedirect(response.statusCode) || location === undefined) {
      return response;
    }
    response.resume();
    const next = new URL(location, current).href;
    // 不许从 https 跳到 http：完整性有签名和 sha256 兜着，但没理由让连接降级
    if (current.startsWith('https:') && !next.startsWith('https:')) {
      throw new Error(`不跟着从 https 跳到别的协议：${next}`);
    }
    current = next;
  }
  throw new Error(`跳转超过 ${String(MAX_REDIRECTS)} 次：${url}`);
}

/**
 * 拿一个小文件的全部字节（清单、签名）。
 * @throws 网络不通、状态码不是 200 时
 */
export async function fetchBytes(url: string, request: ReleaseRequest): Promise<Buffer> {
  const response = await follow(url, request);
  if (response.statusCode !== OK) {
    response.resume();
    throw new ReleaseStatusError(url, response.statusCode ?? 0);
  }
  return readAll(response);
}

function sizeOf(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    // 还没有这个文件：从头下
    return 0;
  }
}

/**
 * 把回应写进文件（从 `start` 接着写的追加）：断了、被取消，收到的照样写完再关、关好了才报错；收到的比 `totalBytes` 多，
 * 马上停写、断开，关好以后删掉文件再报错。
 */
async function writeResponse(
  response: IncomingMessage,
  input: {
    readonly url: string;
    readonly file: string;
    readonly totalBytes: number;
    readonly start: number;
    readonly onProgress: (received: number) => void;
  },
): Promise<void> {
  let received = input.start;
  let isOversized = false;
  const output = createWriteStream(input.file, { flags: input.start > 0 ? 'a' : 'w' });
  const writing = new Promise<void>((resolve, reject) => {
    let failure: unknown;
    response.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received <= input.totalBytes) {
        input.onProgress(received);
        return;
      }
      if (!isOversized) {
        isOversized = true;
        failure = new Error(`${input.url} 比清单写的 ${String(input.totalBytes)} 字节还大，停下了`);
        response.unpipe(output);
        response.destroy();
        // 这一段 pipe 照样会写进去（data 的监听在发出时已经定了），写完再关；文件随后删掉
        process.nextTick(() => output.end());
      }
    });
    // 断了、被取消：已经收到的照样写完再关文件（续传靠它），关好了才报错；不关的话句柄一直开着，取消几次就漏几个
    response.on('error', (error) => {
      // 多了停下那一刻已经安排关文件，不再关第二次
      if (isOversized) {
        return;
      }
      failure = error;
      response.unpipe(output);
      output.end();
    });
    // 写不进（比如磁盘满了）：连接也断掉，别让它挂着
    output.on('error', (error) => {
      response.destroy();
      reject(error);
    });
    output.on('close', () => (failure === undefined ? resolve() : reject(failure)));
    response.pipe(output);
  });
  try {
    await writing;
  } catch (error) {
    if (isOversized) {
      await rm(input.file, { force: true });
    }
    throw error;
  }
}

/**
 * 下载到 `file`：已经有一部分就用 `Range` 接着下（GitHub 的附件支持，回 206）；服务器不认就从头下。
 * 每收到一段报一次进度（已经收到的、总共的）。收到的比 `totalBytes` 多：马上停写、断开、删掉这个文件再报错，不等下完靠
 * sha256 拒（服务器多发多少就写多少，盘会先被写满；需求 0244）。
 * @throws 网络不通、状态码不对、被取消时（已经下的部分留着，下次接着下）；比清单写的大时（文件已删）
 */
export async function downloadTo(input: {
  readonly url: string;
  readonly file: string;
  readonly totalBytes: number;
  readonly request: ReleaseRequest;
  readonly onProgress: (received: number) => void;
}): Promise<void> {
  // 比清单里写的还大：不是这个文件的前一截，从头下（不然每次都带一个越界的 Range，回 416，永远下不完）
  const existingSize = sizeOf(input.file);
  const existing = existingSize > input.totalBytes ? 0 : existingSize;
  if (existing === input.totalBytes) {
    return;
  }
  const headers: Record<string, string> =
    existing > 0 ? { range: `bytes=${String(existing)}-` } : {};
  const response = await follow(input.url, input.request, headers);
  const isResumed = response.statusCode === PARTIAL_CONTENT;
  if (response.statusCode === RANGE_NOT_SATISFIABLE || (!isResumed && response.statusCode !== OK)) {
    response.resume();
    throw new ReleaseStatusError(input.url, response.statusCode ?? 0);
  }
  await writeResponse(response, {
    url: input.url,
    file: input.file,
    totalBytes: input.totalBytes,
    start: isResumed ? existing : 0,
    onProgress: input.onProgress,
  });
}
