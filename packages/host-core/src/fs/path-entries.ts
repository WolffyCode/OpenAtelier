import { entryAt, type FileSystem } from './directory-snapshot.ts';
import { invalidArgument, notADirectory, remoteErrorOf } from './fs-errors.ts';
import { normalizeAbsolutePath, type PathRules } from './host-paths.ts';
import type { FsEntry, FsStat } from '@openatelier/protocol';
import { detailsOf, listedEntryOf } from './listed-entry.ts';

/** 单独看一个路径、建文件夹、改盘上的东西要的东西。 */
export interface PathEntryContext {
  readonly fileSystem: FileSystem;
  readonly rules: PathRules;
  readonly hasPackages: boolean;
}

// 界面设计：名字不能空、不能带 / \ :（冒号在访达里是路径分隔符的历史写法，Windows 上也不合法）
const FORBIDDEN_NAME_CHARACTERS = /[/\\:\0]/u;
const RESERVED_NAMES = new Set(['.', '..']);

/** 一个路径现在的那一项，跟 `list` 给的一样（带大小、修改时间）。 */
export async function listedEntryAt(path: string, context: PathEntryContext): Promise<FsEntry> {
  const entry = await entryAt(path, context);
  return listedEntryOf(path, entry, await detailsOf(path, entry, context.fileSystem));
}

/**
 * 看一个路径：这一项；符号链接再带上它最终指向的那一项（悬空、成环的不带）。
 * @throws `RemoteError`：不是绝对路径 `INVALID_INPUT`、不存在 `NOT_FOUND`、没权限 `PERMISSION_DENIED`
 */
export async function statPath(path: string, context: PathEntryContext): Promise<FsStat> {
  const absolute = normalizeAbsolutePath(path, context.rules);
  try {
    const entry = await listedEntryAt(absolute, context);
    const isLiveLink = entry.linkTarget?.kind === 'dir' || entry.linkTarget?.kind === 'file';
    if (!isLiveLink) {
      return entry;
    }
    const targetPath = await context.fileSystem.realpath(absolute);
    return { ...entry, target: await listedEntryAt(targetPath, context) };
  } catch (error) {
    throw remoteErrorOf(error, absolute);
  }
}

/**
 * 新建、改名时名字要过这一关。
 * @throws `RemoteError`（`INVALID_INPUT`）：名字是空的、是 `.` `..`、带 `/` `\\` `:` 时
 */
export function assertEntryName(name: string): void {
  const isInvalidName =
    name.trim() === '' || RESERVED_NAMES.has(name) || FORBIDDEN_NAME_CHARACTERS.test(name);
  if (isInvalidName) {
    throw invalidArgument(`名字不能是空的、不能是 . 或 ..，也不能带 / \\ :：${name}`);
  }
}

/**
 * 要往里放东西的目录：规整成绝对路径，确认它在、是目录。
 * @throws `RemoteError`：不是绝对路径 `INVALID_INPUT`；不存在或不是目录 `NOT_FOUND`；没权限 `PERMISSION_DENIED`
 */
export async function existingDirectory(
  target: string,
  context: PathEntryContext,
): Promise<string> {
  const directory = normalizeAbsolutePath(target, context.rules);
  let info;
  try {
    info = await context.fileSystem.stat(directory);
  } catch (error) {
    throw remoteErrorOf(error, directory);
  }
  if (!info.isDirectory()) {
    throw notADirectory(directory);
  }
  return directory;
}

/**
 * 在 `parent` 下建一个叫 `name` 的文件夹，返回它的那一项。
 * @throws `RemoteError`：名字不合法、`parent` 不是绝对路径 `INVALID_INPUT`；`parent` 不存在或不是目录
 *   `NOT_FOUND`；重名 `CONFLICT`；没权限 `PERMISSION_DENIED`
 */
export async function makeDirectory(
  request: { readonly parent: string; readonly name: string },
  context: PathEntryContext,
): Promise<FsEntry> {
  assertEntryName(request.name);
  const parent = await existingDirectory(request.parent, context);
  const target = context.rules.path.join(parent, request.name);
  try {
    await context.fileSystem.mkdir(target);
    return await listedEntryAt(target, context);
  } catch (error) {
    throw remoteErrorOf(error, target);
  }
}
