/**
 * 要随消息带的文件（需求 0064）：读出要交给内部引擎的内容、名字和类型，以及读回引擎存下的文件（看图）。
 * 这台电脑上的文件 50MB 封顶，照内部引擎；经连接传 base64 的 32MB 封顶，见 {@link MAX_INLINE_BYTES}。
 */
import { RemoteError, type AttachmentSource } from '@openatelier/sdk';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, sep } from 'node:path';

/** 单个文件最大多少字节（50MB，内部引擎客户端的上限）。 */
export const MAX_ATTACHMENT_BYTES = 52_428_800;
/**
 * 经连接传 base64 的内容（粘贴的、看图读回来的）最大多少字节（32MB）：host 攒着没发出去的数据超过 64MB 就断开连接
 * （connection.ts 的 `MAX_BUFFERED_BYTES`），base64 比原文多三分之一，留出余量。
 */
export const MAX_INLINE_BYTES = 33_554_432;

const BINARY_TYPE = 'application/octet-stream';
// 按扩展名认类型：选的是这台电脑上的文件，没有系统选择器给的类型，常见的几种照标准写，别的当二进制
const TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  pdf: 'application/pdf',
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/typescript',
  json: 'application/json',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  zip: 'application/zip',
};

/** 要交给引擎的一个文件：名字、类型、内容。 */
export interface AttachmentFile {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

const BYTES_PER_MEGABYTE = 1_048_576;

function tooLarge(name: string, maxBytes: number): RemoteError {
  return new RemoteError({
    code: 'INVALID_INPUT',
    message: `「${name}」超过 ${String(maxBytes / BYTES_PER_MEGABYTE)}MB`,
    details: { reason: 'tooLarge' },
  });
}

function typeOfPath(path: string): string {
  const extension = extname(path).slice(1).toLowerCase();
  return TYPES_BY_EXTENSION[extension] ?? BINARY_TYPE;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

async function sizeOfFile(path: string): Promise<number> {
  try {
    const info = await stat(path);
    if (!info.isFile()) {
      throw new RemoteError({
        code: 'INVALID_INPUT',
        message: `${path} 不是文件`,
        details: { reason: 'notFile' },
      });
    }
    return info.size;
  } catch (error) {
    if (isMissing(error)) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `${path} 不在了` });
    }
    throw error;
  }
}

// 真实路径；不在了回 NOT_FOUND
async function realPathOf(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (isMissing(error)) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `${path} 不在了` });
    }
    throw error;
  }
}

async function readPath(path: string, maxBytes: number): Promise<AttachmentFile> {
  if (!isAbsolute(path)) {
    throw new RemoteError({ code: 'INVALID_INPUT', message: `${path} 不是绝对路径` });
  }
  const fileName = basename(path);
  // 先看大小，太大的不读进内存；读完再查一次，防着读的时候文件变大了
  if ((await sizeOfFile(path)) > maxBytes) {
    throw tooLarge(fileName, maxBytes);
  }
  const bytes = await readFile(path);
  if (bytes.byteLength > maxBytes) {
    throw tooLarge(fileName, maxBytes);
  }
  return { fileName, mimeType: typeOfPath(path), bytes };
}

/**
 * 读出要交给引擎的文件：`path` 是这台电脑上的文件（类型按扩展名认），`data` 是客户端给的 base64（名字、类型照它给的）。
 * @throws `RemoteError`：这台电脑上的超过 50MB、base64 的超过 32MB（`INVALID_INPUT`，`details.reason` 为 `tooLarge`）、不是文件（`INVALID_INPUT`，
 * `notFile`）、不是绝对路径（`INVALID_INPUT`）、不在了（`NOT_FOUND`）
 */
export async function readAttachmentSource(source: AttachmentSource): Promise<AttachmentFile> {
  if (source.kind === 'path') {
    return readPath(source.path, MAX_ATTACHMENT_BYTES);
  }
  const bytes = Buffer.from(source.data, 'base64');
  if (bytes.byteLength > MAX_INLINE_BYTES) {
    throw tooLarge(source.name, MAX_INLINE_BYTES);
  }
  return { fileName: source.name, mimeType: source.mimeType, bytes };
}

/**
 * 读回引擎存下的一个文件（看图用）：只认引擎上传目录里的文件，照引擎自己读上传图片的规矩——真实路径（链接解开以后）
 * 要在目录里面、是普通文件；回的是 base64，32MB 封顶（见 {@link MAX_INLINE_BYTES}）。类型按扩展名认。
 * @throws `RemoteError`：不在上传目录里（`INVALID_INPUT`，`details.reason` 为 `notUpload`）、不在了（`NOT_FOUND`）、
 * 不是文件、太大（`INVALID_INPUT`）
 */
export async function readStoredFile(
  path: string,
  uploadsRoot: string,
): Promise<{ readonly data: string; readonly mimeType: string }> {
  const [root, resolved] = await Promise.all([realPathOf(uploadsRoot), realPathOf(path)]);
  const inside = relative(root, resolved);
  const isInside =
    inside !== '' && !inside.startsWith(`..${sep}`) && inside !== '..' && !isAbsolute(inside);
  if (!isInside) {
    throw new RemoteError({
      code: 'INVALID_INPUT',
      message: `${path} 不是引擎存下的文件`,
      details: { reason: 'notUpload' },
    });
  }
  const file = await readPath(resolved, MAX_INLINE_BYTES);
  return { data: Buffer.from(file.bytes).toString('base64'), mimeType: file.mimeType };
}
