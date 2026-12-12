import { randomUUID } from 'node:crypto';
import { chmod, lstat, readdir, readFile, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  isPluginId,
  type PluginDiagnosticInfo,
  type PluginId,
  type ProductManifest,
} from '@openatelier/protocol';
import { isFullVersion } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { z } from 'zod';
import { writeFileAtomically } from '../../fs/atomic-write.ts';
import { ensurePrivateDirectory } from '../../fs/ensure-private-directory.ts';
import { systemErrorCodeOf } from '../../fs/fs-errors.ts';
import { messageOf } from '../../remote/errors.ts';
import { applyDiskEffects, type PluginDataLocators, type RuntimeEffect } from './disk-effects.ts';
import {
  nextInstalled,
  readInstalled,
  type InstalledReading,
  type InstalledState,
  type StoreEffect,
  type StoreEvent,
} from './installed-record.ts';
import {
  MANIFEST_FILE,
  parseManifest,
  verifyPluginFiles,
  type FilesProblem,
  type SignatureState,
} from './verify-files.ts';

/** 建插件仓要的东西。 */
interface PluginStoreOptions {
  /** 数据目录（`OPENATELIER_HOME`）：插件仓在它下面的 `plugins/`。 */
  readonly home: string;
  /**
   * 把一项移进废纸篓；移不进时抛错。没有默认值：host 交它拿到的（正式入口是这台电脑的废纸篓），测试交临时目录，忘了交就编译
   * 不过，不会悄悄动到主人的废纸篓（设计第 10.1 节，需求 0254）。
   */
  readonly moveToTrash: (path: string) => Promise<void>;
  /** 清孤儿时一项没清掉，记一条警告（host 的日志）。 */
  readonly logger: Pick<Logger, 'warn'>;
  /** 安装包带的插件包（需求 0268）：退到自带的那一版时从它放进来。开发版、测试 host 没有。 */
  readonly bundled?: BundledPlacer | undefined;
}

/** 从安装包的种子把一版放进插件仓（状态机的 `place-bundled`）。放不进来自己记日志，不抛。 */
export interface BundledPlacer {
  placeBundled(store: PluginStore, id: PluginId, version: string): Promise<void>;
}

/** 插件仓在盘上的几个位置（设计第 10.1 节）。 */
interface PluginStorePaths {
  readonly root: string;
  readonly installedFile: string;
  readonly store: string;
  readonly trashPending: string;
  readonly staging: string;
}

/** 放一个版本目录的结果：`already-placed` 是同一个版本、同一份内容已经放过；`conflict` 是同一个版本号、内容不一样。 */
type PlaceResult = 'placed' | 'already-placed' | 'conflict';

/** 移进废纸篓的结果：`pending` 是没移成、挪进了 `trash-pending/`，下次启动再试；`missing` 是本来就不在。 */
type TrashResult =
  { readonly kind: 'trashed' | 'missing' } | { readonly kind: 'pending'; readonly reason: string };

/**
 * 清孤儿的结果：`orphansTrashed` 真的进了废纸篓的；进了 `trash-pending/` 的算在 `pendingTrash` 里；`orphansLeft`
 * 这次没清掉、还留在 `store/` 下的（下次启动再清）。
 */
interface OrphanReport {
  orphansTrashed: number;
  orphansLeft: number;
}

const NO_ORPHANS: Readonly<OrphanReport> = { orphansTrashed: 0, orphansLeft: 0 };

/**
 * 启动时整理完的记录，以及清孤儿、重试废纸篓的结果：`isReset` 是这次 `installed.json` 读不出、移走了、从空的重来；
 * `pendingTrash` 是 `trash-pending/` 里还剩几个。
 */
interface StartUpReport extends Readonly<OrphanReport> {
  readonly state: InstalledState;
  readonly isReset: boolean;
  readonly pendingTrash: number;
}

/**
 * 记一串事件的结果：`isRecorded` 为假是 `installed.json` 读不出（内容坏了），什么都没改；`runtimeEffects` 是剩下要编排
 * 去做的起停、取消，按状态机给的顺序；`pendingTrash` 是这次没进废纸篓、挪进 `trash-pending/` 的有几个。
 */
export interface StoreChange {
  readonly isRecorded: boolean;
  readonly state: InstalledState;
  readonly runtimeEffects: readonly RuntimeEffect[];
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
// 解除只读只给属主加位，不设成固定值：私有的数据目录（0700）、密钥文件（0600）不能被放宽，执行位也不能丢
const OWNER_WRITE = 0o200;
const OWNER_ALL = 0o700;
const PERMISSION_BITS = 0o7777;
const JSON_INDENT = 2;
const MISSING_FILE = 'ENOENT';
const NOT_FOUND = 'NOT_FOUND';
const NOT_A_LISTABLE_DIRECTORY: ReadonlySet<unknown> = new Set([MISSING_FILE, 'ENOTDIR']);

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

// 列 trash-pending/、staging/：不在、被一个文件占着都当成空的，启动不能因为它起不来；挪进去那一步会照实报错
async function entryNames(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch (error) {
    if (NOT_A_LISTABLE_DIRECTORY.has(systemErrorCodeOf(error))) {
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
 * 删目录、移进废纸篓、清孤儿之前都先走这一处。只给属主加上写（目录加上读写进），别的位原样留着；先改目录再进去；
 * 符号链接不跟进去。
 */
async function makeWritable(path: string): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    return;
  }
  const mode = info.mode & PERMISSION_BITS;
  if (!info.isDirectory()) {
    await chmod(path, mode | OWNER_WRITE);
    return;
  }
  await chmod(path, mode | OWNER_ALL);
  for (const name of await readdir(path)) {
    await makeWritable(join(path, name));
  }
}

/** 一个位置上是什么：不在、真的目录、别的（文件、符号链接）。用 lstat，不跟进符号链接。 */
async function entryKindOf(path: string): Promise<'missing' | 'directory' | 'other'> {
  try {
    return (await lstat(path)).isDirectory() ? 'directory' : 'other';
  } catch (error) {
    if (systemErrorCodeOf(error) === MISSING_FILE) {
      return 'missing';
    }
    throw error;
  }
}

function isMissingError(error: unknown): boolean {
  const code = systemErrorCodeOf(error);
  return code === NOT_FOUND || code === MISSING_FILE;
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
type LoadVerification =
  | { readonly ok: true; readonly manifest: ProductManifest; readonly signature: SignatureState }
  | { readonly ok: false; readonly problem: PluginDiagnosticInfo };

function tampered(reason: string, file?: string): PluginDiagnosticInfo {
  const params = file === undefined ? { reason } : { reason, file };
  return { code: 'files-tampered', params };
}

// 版本目录装的时候核过，加载前再核不过就是被改过：签名不对单独报，其余（含清单读不出）都是 files-tampered
function diagnosticOf(problem: FilesProblem, file: string | undefined): PluginDiagnosticInfo {
  return problem === 'signature' ? { code: 'bad-signature' } : tampered(problem, file);
}

/**
 * 插件仓（需求 0239，设计第 10.1 节）：`installed.json` 的读写（原子写），版本目录的放、删、移进废纸篓，启动时清孤儿、
 * 重试没移成的废纸篓，加载前核文件。`installed.json` 怎么改由状态机 `nextInstalled` 定，这里只管盘上的事。
 */
export class PluginStore {
  readonly paths: PluginStorePaths;
  private readonly moveItemToTrash: (path: string) => Promise<void>;
  private readonly logger: Pick<Logger, 'warn'>;
  private readonly bundled: BundledPlacer | undefined;
  // 记事件排成一队：读、改、写 installed.json 是一整步，两次不能交错，不然后写的盖掉先写的
  private recording: Promise<unknown> = Promise.resolve();

  constructor(options: PluginStoreOptions) {
    const root = join(options.home, PLUGINS_DIRECTORY);
    this.paths = {
      root,
      installedFile: join(root, INSTALLED_FILE),
      store: join(root, STORE_DIRECTORY),
      trashPending: join(root, TRASH_PENDING_DIRECTORY),
      staging: join(root, STAGING_DIRECTORY),
    };
    this.logger = options.logger;
    this.moveItemToTrash = options.moveToTrash;
    this.bundled = options.bundled;
  }

  /**
   * 读 `installed.json`：不存在是什么都没装过；只有「文件在、内容坏了」（不是 JSON、格式号或字段不对）才当成空的，
   * 并标明读不出。启动时 {@link startUp} 把读不出的移进废纸篓、从空的重来；运行中读不出（启动以后被改坏）就什么都不动，
   * 等下次启动。
   * @throws 读盘出错时（没权限、打开的文件太多、IO 出错……）原样抛出：不能当成「什么都没装」，不然下一步清孤儿会把
   *   版本目录全清进废纸篓；这次启动就不清了
   */
  async read(): Promise<InstalledReading> {
    return readInstalled(await readIfPresent(this.paths.installedFile));
  }

  /**
   * 整份写 `installed.json`（先写临时文件再改名，0600）；`plugins/` 没有就建（0700），不连数据目录一起建。
   * @throws 写不了时（系统错误原样抛出）
   */
  async write(state: InstalledState): Promise<void> {
    await this.ensureRoot();
    await writeFileAtomically(this.paths.installedFile, {
      text: `${JSON.stringify(state, null, JSON_INDENT)}\n`,
      mode: INSTALLED_FILE_MODE,
      warn: (message) => this.logger.warn('%s', message),
    });
  }

  /**
   * 照状态机记一串事件（设计第 10.6 节）：读 `installed.json` → 逐个 `nextInstalled` → 有改动就整份写下去 → 做盘上的副作用
   * （删版本目录、进废纸篓，`dataLocators` 报每个插件的数据在哪）→ 回剩下的起停。先写记录再动盘：中途崩了，留下的版本目录
   * 由下次启动的清孤儿收拾。几次调用排成一队，一次做完再做下一次。`installed.json` 内容坏了（启动以后被改坏）时什么都不改、
   * 不写：插件正跑着，不能在这时从空的重来，等下次启动由 {@link startUp} 重来。
   * @throws 读盘出错、写不了 `installed.json`、删不掉版本目录时（系统错误原样抛出）；这一次出错不挡后面排着的
   */
  apply(events: readonly StoreEvent[], dataLocators: PluginDataLocators): Promise<StoreChange> {
    const change = this.recording.then(() => this.record(events, dataLocators));
    this.recording = change.catch(() => undefined);
    return change;
  }

  /** 建好 `plugins/` 和 `staging/`（0700），不连数据目录一起建；下载、解包往里放东西之前调。@throws 数据目录不在时 */
  async ensureStaging(): Promise<void> {
    await this.ensureRoot();
    await ensurePrivateDirectory(this.paths.staging);
  }

  /**
   * 启动时清暂存（设计第 10.1 节「`staging/` 里除了还能续的 `.part` 都删」）：`staging/` 下除了 `keep` 那一项都删（先解除只读）。
   * 崩在解包和放好之间留下的 `unpack-*` 就这样收拾。暂存是软件自己随时能重新拿到的东西，直接删、不进废纸篓。
   * 这一刻不能有操作在跑。回删了几项；`staging/` 还没有时什么都不做。
   */
  async clearStaging(keep: string): Promise<number> {
    const stale = (await entryNames(this.paths.staging)).filter((name) => name !== keep);
    for (const name of stale) {
      const path = join(this.paths.staging, name);
      await makeWritable(path);
      await rm(path, { recursive: true, force: true });
    }
    return stale.length;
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
   * （在 `staging/` 下），挪是一次改名。`plugins/`、`store/`、`store/<id>/` 没有就按 0700 建，不连数据目录一起建。
   * 设只读失败（里面有符号链接这类）时把目录挪回 `from` 再抛，不在插件仓里留半放好的版本。
   * @throws 挪不过去、设不了只读、里面有符号链接、数据目录不在时
   */
  async place(id: PluginId, version: string, from: string): Promise<PlaceResult> {
    const target = this.versionDirectory(id, version);
    if ((await entryKindOf(target)) !== 'missing') {
      const existing = await fingerprintOf(target);
      const incoming = await fingerprintOf(from);
      const isSameContent = existing !== undefined && existing === incoming;
      return isSameContent ? 'already-placed' : 'conflict';
    }
    await this.ensureRoot();
    await ensurePrivateDirectory(this.paths.store);
    await ensurePrivateDirectory(join(this.paths.store, id));
    await rename(from, target);
    try {
      await makeReadOnly(target);
    } catch (error) {
      await this.undoPlace(target, from, error);
      throw error;
    }
    return 'placed';
  }

  /** 这一版的版本目录在不在（是个真目录）。@throws 读不了时（没权限这类，系统错误原样抛出） */
  async hasVersion(id: PluginId, version: string): Promise<boolean> {
    return (await entryKindOf(this.versionDirectory(id, version))) === 'directory';
  }

  /**
   * 从安装包的种子把这一版放进来（退到自带的，需求 0268）。没有种子（开发版、测试 host）记一条警告：加载前核会发现目录不在。
   */
  async placeBundled(id: PluginId, version: string): Promise<void> {
    if (this.bundled === undefined) {
      this.logger.warn('插件 %s 要退到自带的 %s，这个软件没带插件包', id, version);
      return;
    }
    await this.bundled.placeBundled(this, id, version);
  }

  /**
   * 把一个版本目录挪进 `trash-pending/`、让开位置（本地导入「同号不同内容」，需求 0256 一审 M1、复审 M2）：同一个数据目录里
   * 改名（先解除只读），一定成。新的放好、记上以后调用方用 {@link trashFromPending} 把它移进废纸篓；没换成就
   * {@link putBack}。崩在中间时它还在 `trash-pending/`，启动时跟别的没移成的一样移进废纸篓，不会被删。版本目录不在回
   * `undefined`。
   * @throws 改名、解除只读失败时
   */
  async setAside(id: PluginId, version: string): Promise<string | undefined> {
    const target = this.versionDirectory(id, version);
    if ((await entryKindOf(target)) === 'missing') {
      return undefined;
    }
    await this.ensureRoot();
    await ensurePrivateDirectory(this.paths.trashPending);
    const aside = join(this.paths.trashPending, `${randomUUID()}-${id}-${version}`);
    await makeWritable(target);
    await rename(target, aside);
    return aside;
  }

  /**
   * 把 `trash-pending/` 里的一项移进废纸篓；移不进就留在那里、下次启动再试（回 `pending`），不直接删。
   * @throws 不会：移不进算 `pending`
   */
  async trashFromPending(path: string): Promise<TrashResult> {
    try {
      await this.moveItemToTrash(path);
      return { kind: 'trashed' };
    } catch (error) {
      return isMissingError(error)
        ? { kind: 'missing' }
        : { kind: 'pending', reason: messageOf(error) };
    }
  }

  /**
   * 把 {@link setAside} 挪开的那份挪回原位、设回只读；原位上已经放了别的（没换成的新内容）先删掉。
   * @throws 删、改名、设只读失败时
   */
  async putBack(id: PluginId, version: string, aside: string): Promise<void> {
    await this.deleteVersion(id, version);
    const target = this.versionDirectory(id, version);
    await rename(aside, target);
    await makeReadOnly(target);
  }

  /**
   * 直接删一个版本目录（先解除只读）。只用在设计第 10.6 节第 1、6、12 条：比上一个更旧的、换回时的坏版本、移除的
   * 系统插件，都是软件自己的东西、随时能重新拿到（主人定的例外）。不在也不算错。
   */
  async deleteVersion(id: PluginId, version: string): Promise<void> {
    const target = this.versionDirectory(id, version);
    if ((await entryKindOf(target)) === 'missing') {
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
    if ((await entryKindOf(path)) === 'missing') {
      return { kind: 'missing' };
    }
    await makeWritable(path);
    try {
      await this.moveItemToTrash(path);
      return { kind: 'trashed' };
    } catch (error) {
      if (isMissingError(error)) {
        return { kind: 'missing' };
      }
      await this.ensureRoot();
      await ensurePrivateDirectory(this.paths.trashPending);
      await rename(path, join(this.paths.trashPending, `${randomUUID()}-${basename(path)}`));
      return { kind: 'pending', reason: messageOf(error) };
    }
  }

  /**
   * 启动时：读 `installed.json`；`trash-pending/` 里的再试一次移进废纸篓；内容读不出就把它移进废纸篓、当成空的（格式对不上
   * 就当没有，业务机制第 6.4 节，需求 0278）；再把 `store/` 下记录不认的版本目录（崩在「目录放好了、记录还没写」之间留下的，
   * 从空的重来时就是全部）移进废纸篓（需求 0238「设计」第 6 条：清也是进废纸篓）。先移记录再清目录：中间崩了，下次启动
   * 记录不在，剩下的照样当孤儿清。不扫 `trash-pending/`、`staging/`。一个孤儿清不掉记一条警告、跳过，算进 `orphansLeft`。
   * @throws 读 `installed.json` 时读盘出错（见 {@link PluginStore.read}）、读不出的记录连 `trash-pending/` 也挪不进时：
   *   这次启动什么都不清，调用方要接住这个错
   */
  async startUp(): Promise<StartUpReport> {
    const reading = await this.read();
    await this.retryPendingTrash();
    const isReset = !reading.isReadable;
    if (isReset) {
      await this.trash(this.paths.installedFile);
    }
    const orphans = await this.trashOrphans(reading.state);
    const pendingTrash = (await entryNames(this.paths.trashPending)).length;
    return { state: reading.state, isReset, ...orphans, pendingTrash };
  }

  /**
   * 一版的产物清单，只读、不核签名和文件（插件列表、确认卡显示用；要加载的一律走 {@link verifyBeforeLoad}）。没有、读不懂回
   * undefined。
   * @throws 读不了版本目录里的东西时（没权限、一时的系统错误），原样抛出
   */
  async manifestOf(id: PluginId, version: string): Promise<ProductManifest | undefined> {
    const text = await readIfPresent(join(this.versionDirectory(id, version), MANIFEST_FILE));
    return text === undefined ? undefined : parseManifest(text);
  }

  /**
   * 加载前核一个版本（设计第 10.2 节，验收 21）：签名、每个文件、没有多余的文件（`verifyPluginFiles`），目录里清单写的
   * id 和版本要跟目录一致。过了回读好的产物清单和签名的情况；没过回给界面看的诊断：签名不对是 `bad-signature`，其余
   * 是 `files-tampered`（`reason` 是核不过的原因，含清单读不出的 `bad-manifest`；整个目录不在是 `missing-directory`、
   * 清单不是这个插件这一版是 `not-this-plugin`，版本目录本身是符号链接这类是 `symlink`）。`publicKey` 是 `app.json`
   * 的那一把，开发版是 null。
   * **过了不等于能加载**：签名的情况要拿去过装的那一步的身份规则（`openatelier.` 开头要有我们的签名），比如官方插件的
   * `plugin.sig` 被删了，这里照样过。
   * @throws 读不了版本目录里的东西时（没权限、一时的系统错误），原样抛出
   */
  async verifyBeforeLoad(
    id: PluginId,
    version: string,
    publicKey: string | null,
  ): Promise<LoadVerification> {
    const directory = this.versionDirectory(id, version);
    const kind = await entryKindOf(directory);
    if (kind !== 'directory') {
      return { ok: false, problem: tampered(kind === 'missing' ? 'missing-directory' : 'symlink') };
    }
    const verification = await verifyPluginFiles(directory, publicKey);
    if (!verification.ok) {
      return { ok: false, problem: diagnosticOf(verification.problem, verification.file) };
    }
    const { manifest, signature } = verification;
    const isThisPlugin = manifest.id === id && manifest.version === version;
    if (!isThisPlugin) {
      return { ok: false, problem: tampered('not-this-plugin', MANIFEST_FILE) };
    }
    return { ok: true, manifest, signature };
  }

  private async record(
    events: readonly StoreEvent[],
    dataLocators: PluginDataLocators,
  ): Promise<StoreChange> {
    const reading = await this.read();
    if (!reading.isReadable) {
      return { isRecorded: false, state: reading.state, runtimeEffects: [], pendingTrash: 0 };
    }
    let state = reading.state;
    const effects: StoreEffect[] = [];
    for (const event of events) {
      const next = nextInstalled(state, event);
      state = next.state;
      effects.push(...next.effects);
    }
    if (state !== reading.state) {
      await this.write(state);
    }
    const { runtimeEffects, pendingTrash } = await applyDiskEffects(this, effects, dataLocators);
    return { isRecorded: true, state, runtimeEffects, pendingTrash };
  }

  private async retryPendingTrash(): Promise<void> {
    // 还移不进的留在 trash-pending/，下次启动再试：不能因为一项移不进就挡住启动
    for (const name of await entryNames(this.paths.trashPending)) {
      await this.trashFromPending(join(this.paths.trashPending, name));
    }
  }

  // 一项清不掉（改不了权限、连 trash-pending/ 也挪不进）不挡住启动：记下数，下次启动再清
  private async trashOrphans(state: InstalledState): Promise<OrphanReport> {
    const report = { ...NO_ORPHANS };
    for (const id of await directoryNames(this.paths.store)) {
      const inUse = versionsInUse(state, id);
      const orphans = (await directoryNames(join(this.paths.store, id))).filter(
        (version) => !inUse.has(version),
      );
      for (const version of orphans) {
        const path = join(this.paths.store, id, version);
        try {
          const result = await this.trash(path);
          report.orphansTrashed += result.kind === 'trashed' ? 1 : 0;
        } catch (error) {
          report.orphansLeft += 1;
          this.logger.warn(
            '插件仓里的孤儿目录 %s 这次没清掉，下次启动再试：%s',
            path,
            messageOf(error),
          );
        }
      }
    }
    return report;
  }

  // 设只读失败时把目录挪回 from；挪回也失败时两个错一起抛（原来那个在前），不丢
  private async undoPlace(target: string, from: string, original: unknown): Promise<void> {
    try {
      await makeWritable(target);
      await rename(target, from);
    } catch (undoError) {
      throw new AggregateError(
        [original, undoError],
        `设只读失败，挪回 ${from} 也失败：${messageOf(undoError)}`,
        { cause: undoError },
      );
    }
  }

  // plugins/ 按 0700 建，不连数据目录一起建：放、写记录、挪进 trash-pending/ 都先走这一处
  private async ensureRoot(): Promise<void> {
    await ensurePrivateDirectory(this.paths.root);
  }
}
