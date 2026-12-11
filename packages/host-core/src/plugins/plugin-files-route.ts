import { open, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PLUGIN_FILES_PATH, PLUGIN_GENERATION_MARK, type PluginId } from '@openatelier/protocol';
import { systemErrorCodeOf } from '../fs/fs-errors.ts';

/**
 * host 的 `/plugins/` 路由（需求 0242，方案第 2.10 节）：页面同源取插件的前端部分，谁发的页面谁把这一段转给 host
 * （Mac 客户端主进程、Vite 开发服务器、端到端的 testkit）。地址是 `/plugins/<id>/<版本>/~<代数>/<文件>`，每一段各自
 * `encodeURIComponent` 过。只回已登记那个版本 `files` 表里的文件，按段解码，拼出的路径必须还在那个版本目录下；不回跨源头、
 * 不要凭据：插件代码不是秘密（发在 GitHub 上），能取的只有登记过的文件。
 */

/** 已登记的一个插件版本：它的版本目录，和能回的文件（相对版本目录，用 `/`）。 */
export interface ServedPluginVersion {
  readonly directory: string;
  readonly files: ReadonlySet<string>;
}

/** 按 id、版本、代数找已登记的版本；没登记、代数对不上回 `undefined`。 */
export type ServedVersionLookup = (
  id: PluginId,
  version: string,
  generation: number,
) => ServedPluginVersion | undefined;

/** 一个请求要的是哪个已登记版本里的哪个文件：拼好的磁盘路径。 */
interface RequestedFile {
  readonly path: string;
  readonly contentType: string;
}

const POSIX_SEPARATOR = '/';
const PARENT_DIRECTORY = '..';
/** id、版本、代数三段，后面至少一段文件名。 */
const LEADING_SEGMENTS = 3;
const STATUS = { ok: 200, notFound: 404, methodNotAllowed: 405 } as const;
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);
const DEFAULT_CONTENT_TYPE = 'application/octet-stream';
/** 插件包里会有的几种文件；别的一律按二进制回。 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
/** 解出来的一段不许带这些：`%2F` 这种编码过的分隔符会让「一段」变成两段。 */
const FORBIDDEN_IN_SEGMENT = /[/\\]/;
const GENERATION_PATTERN = /^~(0|[1-9]\d*)$/;
/** 登记了、盘上却没有（版本目录被人动过）：跟没登记一样回 404，加载前核会报它坏了。 */
const MISSING_CODES: ReadonlySet<string> = new Set(['ENOENT', 'EISDIR', 'ENOTDIR']);

async function openServedFile(path: string): Promise<FileHandle | undefined> {
  try {
    return await open(path, 'r');
  } catch (error) {
    if (MISSING_CODES.has(String(systemErrorCodeOf(error)))) {
      return undefined;
    }
    throw error;
  }
}

function decodeSegment(segment: string): string | undefined {
  try {
    const decoded = decodeURIComponent(segment);
    const isUsable = decoded !== '' && !FORBIDDEN_IN_SEGMENT.test(decoded);
    return isUsable ? decoded : undefined;
  } catch {
    // 坏的百分号编码（`%E0%A4` 这种）就是取不到，跟没登记一样回 404
    return undefined;
  }
}

function generationOf(segment: string): number | undefined {
  return GENERATION_PATTERN.test(segment)
    ? Number(segment.slice(PLUGIN_GENERATION_MARK.length))
    : undefined;
}

function isInside(directory: string, path: string): boolean {
  const relativePath = relative(directory, path);
  return (
    relativePath !== '' &&
    !relativePath.startsWith(PARENT_DIRECTORY + sep) &&
    relativePath !== PARENT_DIRECTORY &&
    !isAbsolute(relativePath)
  );
}

/** 地址里认出来的：哪个插件、哪个版本、第几代、版本目录里的哪个文件（用 `/`）。 */
interface PluginFileAddress {
  readonly id: PluginId;
  readonly version: string;
  readonly generation: number;
  readonly file: string;
}

/** 按段解码 `/plugins/<id>/<版本>/~<代数>/<文件>`；段数不够、解码不了、代数不是 `~<整数>` 回 `undefined`。 */
function addressOf(pathname: string): PluginFileAddress | undefined {
  const rawSegments = pathname.slice(PLUGIN_FILES_PATH.length).split(POSIX_SEPARATOR);
  if (rawSegments.length <= LEADING_SEGMENTS) {
    return undefined;
  }
  const [id, version, generationSegment, ...fileSegments] = rawSegments.map(decodeSegment);
  const generation = generationSegment === undefined ? undefined : generationOf(generationSegment);
  const hasBadSegment =
    id === undefined ||
    version === undefined ||
    generation === undefined ||
    fileSegments.some((segment) => segment === undefined);
  if (hasBadSegment) {
    return undefined;
  }
  return { id, version, generation, file: fileSegments.join(POSIX_SEPARATOR) };
}

/**
 * 把请求路径（不带查询串）认成一个已登记的文件。不是 `/plugins/` 开头、地址认不出、没登记、文件不在 `files` 表里、
 * 拼出来跑出版本目录，都回 `undefined`。
 */
export function requestedPluginFile(
  pathname: string,
  lookup: ServedVersionLookup,
): RequestedFile | undefined {
  const address = pathname.startsWith(PLUGIN_FILES_PATH) ? addressOf(pathname) : undefined;
  if (address === undefined) {
    return undefined;
  }
  const served = lookup(address.id, address.version, address.generation);
  if (served === undefined || !served.files.has(address.file)) {
    return undefined;
  }
  const path = join(served.directory, ...address.file.split(POSIX_SEPARATOR));
  if (!isInside(served.directory, path)) {
    return undefined;
  }
  const contentType = CONTENT_TYPES[extname(address.file).toLowerCase()] ?? DEFAULT_CONTENT_TYPE;
  return { path, contentType };
}

/**
 * 回一个 HTTP 请求。是 `/plugins/` 开头的就由这里回（取不到 404、不是 GET/HEAD 回 405），回 `true`；别的路径不碰，
 * 回 `false`，调用方照旧处理。
 * @throws 读文件出了不是「不在」的系统错误、往回写时连接断了（调用方记日志）
 */
export async function servePluginFile(
  request: IncomingMessage,
  response: ServerResponse,
  lookup: ServedVersionLookup,
): Promise<boolean> {
  const pathname = new URL(request.url ?? POSIX_SEPARATOR, 'http://host').pathname;
  if (!pathname.startsWith(PLUGIN_FILES_PATH)) {
    return false;
  }
  if (!READ_METHODS.has(request.method ?? '')) {
    response.writeHead(STATUS.methodNotAllowed).end();
    return true;
  }
  const requested = requestedPluginFile(pathname, lookup);
  const file = requested === undefined ? undefined : await openServedFile(requested.path);
  if (requested === undefined || file === undefined) {
    response.writeHead(STATUS.notFound).end();
    return true;
  }
  try {
    response.writeHead(STATUS.ok, { 'Content-Type': requested.contentType });
    if (request.method === 'HEAD') {
      response.end();
      return true;
    }
    await pipeline(file.createReadStream({ autoClose: false }), response);
    return true;
  } finally {
    await file.close();
  }
}
