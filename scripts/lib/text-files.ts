import { lstatSync } from 'node:fs';
import { extname } from 'node:path';

const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.icns',
  '.webp',
  '.woff',
  '.woff2',
  '.zip',
]);

/** 路径上有没有东西；断了的软链接也算有。 */
export function isPresent(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/**
 * 能按文本读的文件：存在、是普通文件、不是图片字体这类二进制。
 * 软链接不算：它指向的文件本身也在仓库的文件列表里，指向目录的读不了。
 */
export function isReadableTextFile(path: string): boolean {
  const isRegularFile = lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  return isRegularFile && !BINARY_EXTENSIONS.has(extname(path).toLowerCase());
}
