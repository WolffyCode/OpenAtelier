import type { CopyOptions, Stats } from 'node:fs';
import type { FsConflictPolicy, FsEntry } from '@openatelier/protocol';
import { alreadyExists, invalidArgument, remoteErrorOf, systemErrorCodeOf } from './fs-errors.ts';
import { normalizeAbsolutePath } from './host-paths.ts';
import {
  assertEntryName,
  existingDirectory,
  listedEntryAt,
  type PathEntryContext,
} from './path-entries.ts';

// 改盘上的东西（需求 0046）：建空文件、挪（含改名）、拷。一次只动一项；移到废纸篓在 trash.ts。
// 软件里不做找不回来的删除（需求 0071）：重名时替换，原来那一项也是移到废纸篓

/** 改盘上的东西要的：读盘那一套，加上不许挪、不许删的目录，和怎么把一项移到废纸篓。 */
export interface FileOperationContext extends PathEntryContext {
  /** 用户的主目录、host 的数据目录：它们自己、它们的上级、盘的根目录都不许挪走、删掉。 */
  readonly protectedPaths: readonly string[];
  /** 把一项移到这台电脑的废纸篓；替换时被盖掉的那一项走这里。 */
  readonly moveToTrash: (path: string) => Promise<unknown>;
}

/** 把 `source` 放到 `parent` 下、叫 `name`；重名时照 `onConflict`，不给就是 `fail`。 */
export interface Placement {
  readonly source: string;
  readonly parent: string;
  readonly name: string;
  readonly onConflict?: FsConflictPolicy | undefined;
}

const EMPTY_CONTENT = '';
// 只在没有这个文件时建：有了就报已存在，不盖掉
const CREATE_ONLY_FLAG = 'wx';
// 文件夹连里面的一起，符号链接拷链接本身，目标有东西就报错（重名在前面已经处理过）
const COPY_OPTIONS: CopyOptions = {
  recursive: true,
  verbatimSymlinks: true,
  errorOnExist: true,
  force: false,
};
const FIRST_SPARE_NUMBER = 2;
const NOT_THERE_CODES: ReadonlySet<unknown> = new Set(['ENOENT', 'ENOTDIR']);
const CROSS_DEVICE_CODE = 'EXDEV';

/** {@link createFile} 要建的：在哪、叫什么、写什么（不给是空的）、重名时怎么办（不给是 `fail`）。 */
interface NewFile {
  readonly parent: string;
  readonly name: string;
  readonly text?: string | undefined;
  readonly onConflict?: 'fail' | 'keepBoth' | undefined;
}

/**
 * 在 `parent` 下建一个叫 `name` 的文件，写进 `text`（需求 0160），返回它的那一项。只建新的：重名时 `keepBoth`
 * 换成 `名字 2` 这样没人用的名字，`fail` 报重名，原来的都不动。
 * @throws `RemoteError`：名字不合法、`parent` 不是绝对路径 `INVALID_INPUT`；`parent` 不存在或不是目录
 *   `NOT_FOUND`；重名 `CONFLICT`（原来的不动）；没权限 `PERMISSION_DENIED`
 */
export async function createFile(
  request: NewFile,
  context: FileOperationContext,
): Promise<FsEntry> {
  assertEntryName(request.name);
  const parent = await existingDirectory(request.parent, context);
  const { path } = context.rules;
  const wanted = path.join(parent, request.name);
  const isTaken = (await infoAt(wanted, context)) !== undefined;
  const name =
    isTaken && request.onConflict === 'keepBoth'
      ? await spareNameIn(
          parent,
          { name: request.name, isDirectory: false, number: FIRST_SPARE_NUMBER },
          context,
        )
      : request.name;
  const target = path.join(parent, name);
  try {
    // 只建新的：查过之后被别人抢先建了同名的，系统也会拒掉（wx），不会写坏原来的文件
    await context.fileSystem.writeFile(target, request.text ?? EMPTY_CONTENT, {
      flag: CREATE_ONLY_FLAG,
    });
    return await listedEntryAt(target, context);
  } catch (error) {
    throw remoteErrorOf(error, target);
  }
}

/** 这个路径上现在有没有东西：符号链接看它自己，悬空的也算有。 */
async function infoAt(path: string, context: FileOperationContext): Promise<Stats | undefined> {
  try {
    return await context.fileSystem.lstat(path);
  } catch (error) {
    if (NOT_THERE_CODES.has(systemErrorCodeOf(error))) {
      return undefined;
    }
    throw remoteErrorOf(error, path);
  }
}

async function existingInfoAt(path: string, context: FileOperationContext): Promise<Stats> {
  try {
    return await context.fileSystem.lstat(path);
  } catch (error) {
    throw remoteErrorOf(error, path);
  }
}

/** `path` 是不是 `directory` 自己或者在它里面。 */
function isWithin(path: string, directory: string, context: FileOperationContext): boolean {
  const { sep } = context.rules.path;
  const prefix = directory.endsWith(sep) ? directory : `${directory}${sep}`;
  return path === directory || path.startsWith(prefix);
}

/**
 * 这一项能不能挪走、删掉。
 * @throws `RemoteError`（`INVALID_INPUT`）：它是盘的根目录、主目录、host 的数据目录，或者这些在它里面时
 */
export function assertRemovable(path: string, context: FileOperationContext): void {
  const holdsProtected = context.protectedPaths.some((each) => isWithin(each, path, context));
  if (holdsProtected || path === context.rules.path.parse(path).root) {
    throw invalidArgument(`不能挪走、删掉 ${path}：盘的根目录、主目录和后台的数据目录要留着`);
  }
}

/** 目录里一个没人用的名字：`名字 2`、`名字 3`……，文件加在扩展名前面（`a 2.txt`）。 */
async function spareNameIn(
  parent: string,
  wanted: { readonly name: string; readonly isDirectory: boolean; readonly number: number },
  context: FileOperationContext,
): Promise<string> {
  const { path } = context.rules;
  const parts = wanted.isDirectory ? { name: wanted.name, ext: '' } : path.parse(wanted.name);
  const candidate = `${parts.name} ${wanted.number}${parts.ext}`;
  if ((await infoAt(path.join(parent, candidate), context)) === undefined) {
    return candidate;
  }
  return spareNameIn(parent, { ...wanted, number: wanted.number + 1 }, context);
}

/** 查过了的一次放置：来源和它现在的样子，要放到哪个目录、哪个路径。 */
interface PlannedPlacement {
  readonly source: string;
  readonly sourceInfo: Stats;
  readonly parent: string;
  readonly target: string;
}

async function planPlacement(
  request: Placement,
  context: FileOperationContext,
): Promise<PlannedPlacement> {
  assertEntryName(request.name);
  const source = normalizeAbsolutePath(request.source, context.rules);
  const sourceInfo = await existingInfoAt(source, context);
  const parent = await existingDirectory(request.parent, context);
  const target = context.rules.path.join(parent, request.name);
  const isIntoItself = target !== source && isWithin(target, source, context);
  if (isIntoItself) {
    throw invalidArgument(`不能把 ${source} 放进它自己里面`);
  }
  return { source, sourceInfo, parent, target };
}

function isSameEntry(first: Stats, second: Stats): boolean {
  return first.ino === second.ino && first.dev === second.dev;
}

/**
 * 目标上已经有一项 `occupant` 时照 `onConflict` 定下最后放到哪：`fail` 报重名，`keepBoth` 换个名字，`replace` 先把它去掉。
 * @throws `RemoteError`：`fail` 时 `CONFLICT`；要去掉的就是来源自己、或者是不许删的目录时 `INVALID_INPUT`
 */
async function settleConflict(
  plan: PlannedPlacement & { readonly occupant: Stats },
  onConflict: FsConflictPolicy,
  context: FileOperationContext,
): Promise<string> {
  const { path } = context.rules;
  if (onConflict === 'fail') {
    throw alreadyExists(plan.target);
  }
  if (onConflict === 'keepBoth') {
    const name = await spareNameIn(
      plan.parent,
      {
        name: path.basename(plan.target),
        isDirectory: plan.sourceInfo.isDirectory(),
        number: FIRST_SPARE_NUMBER,
      },
      context,
    );
    return path.join(plan.parent, name);
  }
  if (isSameEntry(plan.sourceInfo, plan.occupant)) {
    throw invalidArgument(`不能用 ${plan.source} 替换它自己`);
  }
  assertRemovable(plan.target, context);
  await context.moveToTrash(plan.target);
  return plan.target;
}

// 系统不许跨盘直接改名：先拷过去，再删原来的
async function renameOrCarry(
  source: string,
  target: string,
  context: FileOperationContext,
): Promise<void> {
  try {
    await context.fileSystem.rename(source, target);
  } catch (error) {
    if (systemErrorCodeOf(error) !== CROSS_DEVICE_CODE) {
      throw error;
    }
    await context.fileSystem.cp(source, target, COPY_OPTIONS);
    await context.fileSystem.rm(source, { recursive: true });
  }
}

/**
 * 把一项挪成 `parent` 下叫 `name` 的一项，返回挪过去以后的这一项；`parent` 就是它原来的目录时是改名。目标就是它自己时
 * 什么都不做。只换大小写的改名（不分大小写的盘上目标「已经有了」，其实就是它自己）照常改。
 * @throws `RemoteError`：来源或 `parent` 不存在 `NOT_FOUND`；重名又没说怎么办 `CONFLICT`；名字不合法、挪进自己里面、
 *   来源是不许挪的目录 `INVALID_INPUT`；没权限 `PERMISSION_DENIED`
 */
export async function movePath(
  request: Placement,
  context: FileOperationContext,
): Promise<FsEntry> {
  const plan = await planPlacement(request, context);
  if (plan.target === plan.source) {
    return listedEntryAt(plan.source, context);
  }
  assertRemovable(plan.source, context);
  const occupant = await infoAt(plan.target, context);
  const isTaken = occupant !== undefined && !isSameEntry(plan.sourceInfo, occupant);
  try {
    const target = isTaken
      ? await settleConflict({ ...plan, occupant }, request.onConflict ?? 'fail', context)
      : plan.target;
    await renameOrCarry(plan.source, target, context);
    return await listedEntryAt(target, context);
  } catch (error) {
    throw remoteErrorOf(error, plan.target);
  }
}

/**
 * 把一项拷成 `parent` 下叫 `name` 的一项（文件夹连里面的一起，符号链接拷链接本身），返回新的这一项；原来的不动。
 * @throws `RemoteError`：来源或 `parent` 不存在 `NOT_FOUND`；重名又没说怎么办 `CONFLICT`；名字不合法、拷进自己里面、
 *   用 `replace` 盖掉它自己 `INVALID_INPUT`；没权限 `PERMISSION_DENIED`
 */
export async function copyPath(
  request: Placement,
  context: FileOperationContext,
): Promise<FsEntry> {
  const plan = await planPlacement(request, context);
  const occupant = await infoAt(plan.target, context);
  try {
    const target =
      occupant === undefined
        ? plan.target
        : await settleConflict({ ...plan, occupant }, request.onConflict ?? 'fail', context);
    await context.fileSystem.cp(plan.source, target, COPY_OPTIONS);
    return await listedEntryAt(target, context);
  } catch (error) {
    throw remoteErrorOf(error, plan.target);
  }
}
