import { constants } from 'node:fs';
import type { FsEntry } from '@openatelier/protocol';
import type { FileSystem, SnapshotEntry } from './directory-snapshot.ts';

/** 一项的修改时间、大小和读不读得了：取文件信息才知道。 */
export interface EntryDetails {
  readonly mtimeMs?: number;
  readonly size?: number;
  readonly isReadable: boolean;
}

const READ_FILE = constants.R_OK;
// 目录要能读也要能进
const READ_DIRECTORY = constants.R_OK | constants.X_OK;

async function canRead(
  path: string,
  entry: SnapshotEntry,
  fileSystem: FileSystem,
): Promise<boolean> {
  try {
    await fileSystem.access(path, entry.isFolder ? READ_DIRECTORY : READ_FILE);
    return true;
  } catch {
    // 读不了正是要的答案，原因不用往外报
    return false;
  }
}

/** 取一项的修改时间、大小，查读不读得了；链接的时间和大小是链接本身的。 */
export async function detailsOf(
  path: string,
  entry: SnapshotEntry,
  fileSystem: FileSystem,
): Promise<EntryDetails> {
  let info;
  try {
    info = await fileSystem.lstat(path);
  } catch {
    // 读目录之后这一项被删了、或者取不到信息：照样列出来，只是没有时间和大小
    return { isReadable: false };
  }
  const isReadable = await canRead(path, entry, fileSystem);
  if (entry.kind !== 'file') {
    return { mtimeMs: info.mtimeMs, isReadable };
  }
  return { mtimeMs: info.mtimeMs, size: info.size, isReadable };
}

/** 拼成返回给客户端的样子：大小只有文件有，取不到信息时没有修改时间，读不了的 `readable` 为假。 */
export function listedEntryOf(path: string, entry: SnapshotEntry, details: EntryDetails): FsEntry {
  return {
    name: entry.name,
    path,
    kind: entry.kind,
    ...(entry.linkTarget === undefined ? {} : { linkTarget: { kind: entry.linkTarget } }),
    ...(details.size === undefined ? {} : { size: details.size }),
    ...(details.mtimeMs === undefined ? {} : { mtime: new Date(details.mtimeMs).toISOString() }),
    hidden: entry.isHidden,
    readable: details.isReadable,
  };
}
