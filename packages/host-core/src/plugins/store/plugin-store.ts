import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  isPluginId,
  type PluginDiagnosticInfo,
  type PluginId,
  type ProductManifest,
} from '@openatelier/protocol';
import { isFullVersion } from '@openatelier/sdk';
import { z } from 'zod';
import { writeFileAtomically } from '../../fs/atomic-write.ts';
import { ensurePrivateDirectory } from '../../fs/ensure-private-directory.ts';
import { systemErrorCodeOf } from '../../fs/fs-errors.ts';
import { moveToTrash } from '../../fs/trash.ts';
import { messageOf } from '../../remote/errors.ts';
import {
  emptyInstalled,
  readInstalled,
  type InstalledReading,
  type InstalledState,
} from './installed-record.ts';
import {
  MANIFEST_FILE,
  verifyPluginFiles,
  type FilesProblem,
  type SignatureState,
} from './verify-files.ts';

/** 建插件仓要的东西。 */
export interface PluginStoreOptions {
  /** 数据目录（`OPENATELIER_HOME`）：插件仓在它下面的 `plugins/`。 */
  readonly home: string;
  /**
   * 把一项移进这台电脑的废纸篓；移不进时抛错。默认用 host-core 的 `moveToTrash`；测试换成移进临时目录，
   * 不碰主人的废纸篓（设计第 10.1 节）。
   */
  readonly moveToTrash?: (path: string) => Promise<void>;
}

/** 插件仓在盘上的几个位置（设计第 10.1 节）。 */
export interface PluginStorePaths {
  readonly root: string;
  readonly installedFile: string;
  readonly store: string;
  readonly trashPending: string;
  readonly staging: string;
}

/** 放一个版本目录的结果：`already-placed` 是同一个版本、同一份内容已经放过；`conflict` 是同一个版本号、内容不一样。 */
export type PlaceResult = 'placed' | 'already-placed' | 'conflict';

/** 移进废纸篓的结果：`pending` 是没移成、挪进了 `trash-pending/`，下次启动再试；`missing` 是本来就不在。 */
export type TrashResult =
  { readonly kind: 'trashed' | 'missing' } | { readonly kind: 'pending'; readonly reason: string };

/** 启动时读到的记录，以及清孤儿、重试废纸篓的结果；`pendingTrash` 是 `trash-pending/` 里还剩几个。 */
export interface StartUpReport extends InstalledReading {
  readonly orphansTrashed: number;
  readonly pendingTrash: number;
}

const PLUGINS_DIRECTORY = 'plugins';
const INSTALLED_FILE = 'installed.json';
const STORE_DIRECTORY = 'store';
const TRASH_PENDING_DIRECTORY = 'trash-pending';
const STAGING_DIRECTORY = 'staging';
const INSTALLED_FILE_MODE = 0o600;
const READ_ONLY_DIRECTORY_MODE = 0o555;
const READ_ONLY_FILE_MODE = 0o444;
const WRITABLE_DIRECTORY_MODE = 0o755;
const WRITABLE_FILE_MODE = 0o644;
const JSON_INDENT = 2;
const MISSING_FILE = 'ENOENT';
const NOT_FOUND = 'NOT_FOUND';

const fingerprintSchema = z.looseObject({ fingerprint: z.string() });

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (systemErrorCodeOf(error) === MISSING_FILE) {
      return undefined;
    }
    throw error;
  }
}

async function fingerprintOf(directory: string): Promise<string | undefined> {
  const text = await readIfPresent(join(directory, MANIFEST_FILE));
  if (text === undefined) {
    return undefined;
  }
  try {
    const parsed = fingerprintSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.fingerprint : undefined;
  } catch {
    // 不是 JSON：没有指纹可比，调用方当成内容不一样
    return undefined;
  }
}

async function directoryNames(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (systemErrorCodeOf(error) === MISSING_FILE) {
      return [];
    }
    throw error;
  }
}

async function entryNames(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch (error) {
    if (systemErrorCodeOf(error) === MISSING_FILE) {
      return [];
    }
    throw error;
  }
}

// 先改子项再改目录：目录先设成只读，里面的东西就改不了权限了。遇到符号链接不跟进去（chmod 会改到链接指向的地方）
async function makeReadOnly(path: string): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    throw new Error(`版本目录里有符号链接：${path}`);
  }
  if (!info.isDirectory()) {
    await chmod(path, READ_ONLY_FILE_MODE);
    return;
  }
  for (const name of await readdir(path)) {
    await makeReadOnly(join(path, name));
  }
  await chmod(path, READ_ONLY_DIRECTORY_MODE);
}

/**
 * 解除只读：权限 555 的目录 `mv` 到别处报没权限、`rm -rf` 也删不掉里面的文件（设计第 10.1 节，审核员本机实测）。
 * 删目录、移进废纸篓、清孤儿之前都先走这一处。先改目录再进去；符号链接不跟进去。
 */
async function makeWritable(path: string): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    return;
  }
  if (!info.isDirectory()) {
    await chmod(path, WRITABLE_FILE_MODE);
    return;
  }
  await chmod(path, WRITABLE_DIRECTORY_MODE);
  for (const name of await readdir(path)) {
    await makeWritable(join(path, name));
  }
}

async function isPresent(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (systemErrorCodeOf(error) === MISSING_FILE) {
      return false;
    }
    throw error;
  }
}

function isMissingError(error: unknown): boolean {
  const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined;
  return code === NOT_FOUND || systemErrorCodeOf(error) === MISSING_FILE;
}

function versionsInUse(state: InstalledState, id: string): ReadonlySet<string> {
  const plugin = Object.hasOwn(state.plugins, id) ? state.plugins[id] : undefined;
  if (plugin === undefined) {
    return new Set();
  }
  return new Set(
    [plugin.current.version, plugin.previous?.version].filter((each) => each !== undefined),
  );
}

/** 加载前核的结果：过了给出产物清单和签名的情况，没过给出界面显示用的诊断。 */
export type LoadVerification =
  | { readonly ok: true; readonly manifest: ProductManifest; readonly signature: SignatureState }
  | { readonly ok: false; readonly problem: PluginDiagnosticInfo };

function tamperedAt(reason: string, file?: string): LoadVerification {
  const params = file === undefined ? { reason } : { reason, file };
  return { ok: false, problem: { code: 'files-tampered', params } };
}

// 版本目录装的时候核过，加载前再核不过就是被改过：签名不对单独报，其余（含清单读不出）都是 files-tampered
function diagnosticOf(problem: FilesProblem, file: string | undefined): PluginDiagnosticInfo {
  if (problem === 'signature') {
    return { code: 'bad-signature' };
  }
  const params = file === undefined ? { reason: problem } : { reason: problem, file };
  return { code: 'files-tampered', params };
}

/**
 * 插件仓（需求 0239，设计第 10.1 节）：`installed.json` 的读写（原子写），版本目录的放、删、移进废纸篓，启动时清孤儿、
 * 重试没移成的废纸篓，加载前核文件。`installed.json` 怎么改由状态机 `nextInstalled` 定，这里只管盘上的事。
 */
export class PluginStore {
  readonly paths: PluginStorePaths;
  readonly #trash: (path: string) => Promise<void>;

  constructor(options: PluginStoreOptions) {
    const root = join(options.home, PLUGINS_DIRECTORY);
    this.paths = {
      root,
      installedFile: join(root, INSTALLED_FILE),
      store: join(root, STORE_DIRECTORY),
      trashPending: join(root, TRASH_PENDING_DIRECTORY),
      staging: join(root, STAGING_DIRECTORY),
    };
    this.#trash =
      options.moveToTrash ??
      (async (path) => {
        await moveToTrash(path, process.platform);
      });
  }

  /** 读 `installed.json`：不存在是什么都没装过；读不了、格式不对都当成空的，并标明读不出。 */
  async read(): Promise<InstalledReading> {
    let text: string | undefined;
    try {
      text = await readIfPresent(this.paths.installedFile);
    } catch {
      // 没权限、是个目录这类：跟内容坏了一样当成读不出，插件仓据此不动任何版本目录
      return { state: emptyInstalled(), isReadable: false };
    }
    return readInstalled(text);
  }

  /**
   * 整份写 `installed.json`（先写临时文件再改名，0600）；`plugins/` 没有就建（0700），不连数据目录一起建。
   * @throws 写不了时（系统错误原样抛出）
   */
  async write(state: InstalledState): Promise<void> {
    await ensurePrivateDirectory(this.paths.root);
    await writeFileAtomically(
      this.paths.installedFile,
      `${JSON.stringify(state, null, JSON_INDENT)}\n`,
      INSTALLED_FILE_MODE,
    );
  }

  /**
   * 一个版本目录的位置：`store/<id>/<版本>/`。只从合规的插件 id 和完整版本号拼，拼出来一定在 `store/` 下面。
   * @throws id 或版本号不合规时
   */
  versionDirectory(id: PluginId, version: string): string {
    if (!isPluginId(id) || !isFullVersion(version)) {
      throw new Error(`插件 id 或版本号不合规：${id} ${version}`);
    }
    return join(this.paths.store, id, version);
  }

  /**
   * 把解好、校验过的目录 `from` 挪进 `store/<id>/<版本>/` 并设成只读（目录 555、文件 444）。同一个版本已经放过：
   * 指纹一样回 `already-placed`，不一样回 `conflict`，原来的都不动，`from` 留给调用方清。`from` 要跟插件仓在同一个卷上
   * （在 `staging/` 下），挪是一次改名。
   * @throws 挪不过去、设不了只读、里面有符号链接时
   */
  async place(id: PluginId, version: string, from: string): Promise<PlaceResult> {
    const target = this.versionDirectory(id, version);
    if (await isPresent(target)) {
      const existing = await fingerprintOf(target);
      const incoming = await fingerprintOf(from);
      const isSameContent = existing !== undefined && existing === incoming;
      return isSameContent ? 'already-placed' : 'conflict';
    }
    await mkdir(join(this.paths.store, id), { recursive: true });
    await rename(from, target);
    await makeReadOnly(target);
    return 'placed';
  }

  /**
   * 直接删一个版本目录（先解除只读）。只用在设计第 10.6 节第 1、6、12 条：比上一个更旧的、换回时的坏版本、移除的
   * 系统插件，都是软件自己的东西、随时能重新拿到（主人定的例外）。不在也不算错。
   */
  async deleteVersion(id: PluginId, version: string): Promise<void> {
    const target = this.versionDirectory(id, version);
    if (!(await isPresent(target))) {
      return;
    }
    await makeWritable(target);
    await rm(target, { recursive: true, force: true });
  }

  /**
   * 把一项移进废纸篓（先解除只读）。移不进（没权限、不是 Mac、跨卷）就挪进 `trash-pending/`、下次启动再试，不直接删：
   * `installed.json` 那时已经不认它了，留在 `store/` 下会被当成孤儿（设计第 10.1 节）。
   * @throws 连 `trash-pending/` 也挪不进时
   */
  async trash(path: string): Promise<TrashResult> {
    if (!(await isPresent(path))) {
      return { kind: 'missing' };
    }
    await makeWritable(path);
    try {
      await this.#trash(path);
      return { kind: 'trashed' };
    } catch (error) {
      if (isMissingError(error)) {
        return { kind: 'missing' };
      }
      await ensurePrivateDirectory(this.paths.root);
      await mkdir(this.paths.trashPending, { recursive: true });
      await rename(path, join(this.paths.trashPending, `${randomUUID()}-${basename(path)}`));
      return { kind: 'pending', reason: messageOf(error) };
    }
  }

  /**
   * 启动时：读 `installed.json`；`trash-pending/` 里的再试一次移进废纸篓；读得出时把 `store/` 下它不认的版本目录
   * （崩在「目录放好了、记录还没写」之间留下的）移进废纸篓（需求 0238「设计」第 6 条：清也是进废纸篓）。读不出时
   * 不动任何版本目录。不扫 `trash-pending/`、`staging/`。
   */
  async startUp(): Promise<StartUpReport> {
    const reading = await this.read();
    await this.retryPendingTrash();
    const orphansTrashed = reading.isReadable ? await this.trashOrphans(reading.state) : 0;
    const pendingTrash = (await entryNames(this.paths.trashPending)).length;
    return { ...reading, orphansTrashed, pendingTrash };
  }

  /**
   * 加载前核一个版本（设计第 10.2 节，验收 21）：签名、每个文件、没有多余的文件（`verifyPluginFiles`），目录里清单写的
   * id 和版本要跟目录一致。过了回读好的产物清单和签名的情况；没过回给界面看的诊断：签名不对是 `bad-signature`，其余
   * 是 `files-tampered`（`reason` 是核不过的原因，含清单读不出的 `bad-manifest`；整个目录不在是 `missing-directory`、
   * 清单不是这个插件这一版是 `not-this-plugin`）。`publicKey` 是 `app.json` 的那一把，开发版是 null。
   */
  async verifyBeforeLoad(
    id: PluginId,
    version: string,
    publicKey: string | null,
  ): Promise<LoadVerification> {
    const directory = this.versionDirectory(id, version);
    if (!(await isPresent(directory))) {
      return tamperedAt('missing-directory');
    }
    const verification = await verifyPluginFiles(directory, publicKey);
    if (!verification.ok) {
      return { ok: false, problem: diagnosticOf(verification.problem, verification.file) };
    }
    const { manifest, signature } = verification;
    const isThisPlugin = manifest.id === id && manifest.version === version;
    if (!isThisPlugin) {
      return tamperedAt('not-this-plugin', MANIFEST_FILE);
    }
    return { ok: true, manifest, signature };
  }

  private async retryPendingTrash(): Promise<void> {
    for (const name of await entryNames(this.paths.trashPending)) {
      const path = join(this.paths.trashPending, name);
      try {
        await this.#trash(path);
      } catch {
        // 还移不进的留在 trash-pending/，下次启动再试：不能因为一项移不进就挡住启动
      }
    }
  }

  private async trashOrphans(state: InstalledState): Promise<number> {
    let trashed = 0;
    for (const id of await directoryNames(this.paths.store)) {
      const inUse = versionsInUse(state, id);
      const orphans = (await directoryNames(join(this.paths.store, id))).filter(
        (version) => !inUse.has(version),
      );
      for (const version of orphans) {
        await this.trash(join(this.paths.store, id, version));
        trashed += 1;
      }
    }
    return trashed;
  }
}
