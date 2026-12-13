import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import {
  PLUGIN_DISABLED_REASONS,
  RemoteError,
  type AppChange,
  type ImportComparison,
  type PluginDiagnosticInfo,
  type PluginEntry,
  type PluginId,
  type PluginKind,
  type ProductManifest,
  type SeedPlugin,
} from '@openatelier/protocol';
import { compareVersions } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import type { HostTimers } from '../../timers.ts';
import { currentLoadProblemOf, isDamage } from '../plugin-candidates.ts';
import type { PluginService, PluginServiceStore } from '../plugin-service.ts';
import type { BundledSeeds } from '../seeds/bundled-seeds.ts';
import type { InstalledState, StoreEvent } from '../store/installed-record.ts';
import type { PluginStore, StoreChange } from '../store/plugin-store.ts';
import { capabilityFingerprintOf, confirmCardOf, type CardItemInput } from './confirm-cards.ts';
import { fetchVerifiedPlugin } from './fetch-verified.ts';
import { importComparisonOf } from './import-comparison.ts';
import {
  brokenPlugins,
  installProblems,
  sortedByKind,
  worldPluginOf,
  type InstallProblem,
  type WorldPlugin,
} from './install-checks.ts';
import { assertImportablePath, readLocalPackage } from './local-package.ts';
import type { Operation, OperationQueue } from './operation-queue.ts';
import type { CardDecision, PendingCards } from './pending-cards.ts';
import type { PluginCatalog } from './plugin-catalog.ts';
import type { PluginDownloads } from './plugin-downloads.ts';
import type { PluginListSource } from './plugin-list.ts';
import { NOTICE_CODES, type PluginNotices } from './plugin-notices.ts';

/** 插件的操作要的东西（只要用到的那几样）。 */
export interface PluginOperationsParts {
  /** 插件仓（这次读得出时才有操作）。 */
  readonly store: Omit<PluginServiceStore, 'store'> & {
    readonly store: Pick<
      PluginStore,
      | 'read'
      | 'apply'
      | 'manifestOf'
      | 'place'
      | 'paths'
      | 'ensureStaging'
      | 'trashFromPending'
      | 'setAside'
      | 'putBack'
    >;
  };
  readonly plugins: Pick<PluginService, 'useStoreVersion' | 'remove' | 'loadProblems'>;
  readonly catalog: Pick<PluginCatalog, 'entries' | 'latestOf' | 'hasUpdate'>;
  readonly downloads: PluginDownloads;
  /** 共用检查；开发版、alpha 没有，「检查更新」什么都不做。 */
  readonly feed:
    { readonly check: (options: { readonly isManual: boolean }) => Promise<unknown> } | undefined;
  readonly queue: OperationQueue;
  readonly cards: PendingCards;
  readonly notices: PluginNotices;
  readonly list: Pick<PluginListSource, 'refresh'>;
  readonly timers: Pick<HostTimers, 'now'>;
  readonly logger: Pick<Logger, 'warn' | 'info'>;
}

type InstalledPlugin = InstalledState['plugins'][string];

/** 装、更新时卡上的一个插件：要换上的那一版的条目，为什么在卡上。 */
interface Offered {
  readonly id: PluginId;
  readonly entry: PluginEntry;
  readonly reason: CardItemInput['reason'];
}

/**
 * 下好、核过的一版从哪来：总清单（带条目，换上、不要了都清掉下好的包）、本地的一个包（导入，带跟已有的比出来的结果）或者安装包带
 * 的插件包（装回软件自带的，需求 0268）。
 */
type FetchedSource =
  | { readonly origin: 'market'; readonly entry: PluginEntry }
  | { readonly origin: 'local'; readonly path: string; readonly comparison: ImportComparison }
  | { readonly origin: 'bundled' };

/** 下好（或者从本地拆开）、核过、等着换上的一版。 */
interface Fetched {
  readonly id: PluginId;
  readonly reason: CardItemInput['reason'];
  readonly directory: string;
  readonly manifest: ProductManifest;
  readonly kind: PluginKind;
  readonly source: FetchedSource;
}

/** 换上以后的样子跟现在比：换掉哪几个、去掉哪几个。 */
interface WorldChange {
  readonly replaced: ReadonlyMap<PluginId, WorldPlugin>;
  readonly removed: ReadonlySet<PluginId>;
}

// 装不了的原因里，这几种不出卡（要先更新软件、换平台）；缺系统插件照样出卡，写进 problems
const BLOCKS_WITHOUT_CARD: readonly string[] = [
  'api-too-old',
  'api-too-new',
  'app-too-old',
  'no-package-for-platform',
];
const FIRST_STEP = { kind: 'verifying' } as const;
const NOTHING_REMOVED: ReadonlySet<PluginId> = new Set();

function refused(code: 'INVALID_INPUT' | 'NOT_FOUND' | 'CONFLICT', message: string): RemoteError {
  return new RemoteError({ code, message });
}

function situationChanged(): RemoteError {
  return refused('CONFLICT', '情况变了，重新点一次');
}

function isCanceled(error: unknown): boolean {
  return error instanceof RemoteError && error.code === 'CANCELED';
}

function isConflict(error: unknown): boolean {
  return error instanceof RemoteError && error.code === 'CONFLICT';
}

function causeOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 这台主机上装着的插件在影响核对结论的那几样上的指纹（需求 0254 一审 M1、M2）：种类、现在用的和上一个版本、启用、停用原因。
 * 试用、转正这类不影响结论的不算，卡挂着时插件转正了不会被当成「情况变了」。
 */
function worldFingerprintOf(state: InstalledState): string {
  const plugins = Object.entries(state.plugins)
    .map(([id, plugin]) => [
      id,
      plugin.kind,
      plugin.current.version,
      plugin.previous?.version ?? null,
      plugin.isEnabled,
      plugin.disabledReason ?? null,
    ])
    .toSorted(([first], [second]) => String(first).localeCompare(String(second)));
  return JSON.stringify(plugins);
}

function commitsOf(entry: PluginEntry): Set<string> {
  return new Set(entry.changes.map(({ commit }) => commit));
}

// 卡上的变更记录：在线装取条目的；本地的包只带它自己这一版的，取产物清单的
function changesOf(item: Fetched): readonly AppChange[] {
  return item.source.origin === 'market' ? item.source.entry.changes : item.manifest.changes;
}

function comparisonOf(item: Fetched): ImportComparison | undefined {
  return item.source.origin === 'local' ? item.source.comparison : undefined;
}

function cardItemInputOf(
  item: Fetched,
  state: InstalledState,
  current: CardItemInput['current'],
): CardItemInput {
  const { source } = item;
  return {
    reason: item.reason,
    change: cardChangeOf(item, state),
    plugin: worldPluginOf(item.manifest, item.kind),
    ...(current === undefined ? {} : { current }),
    changes: changesOf(item),
    ...(source.origin === 'local'
      ? { imported: { comparison: source.comparison, path: source.path } }
      : {}),
  };
}

function cardChangeOf(item: Fetched, state: InstalledState): CardItemInput['change'] {
  if (item.source.origin === 'local') {
    return 'import';
  }
  return item.source.origin === 'bundled' ? 'restore-bundled' : marketChangeOf(item, state);
}

// 在线的：没装是装；装着同一版是重新装一次（只有现在这一版坏了才走得到，需求 0260）；别的是更新
function marketChangeOf(item: Fetched, state: InstalledState): CardItemInput['change'] {
  const installed = state.plugins[item.id];
  if (installed === undefined) {
    return 'install';
  }
  return installed.current.version === item.manifest.version ? 'reinstall' : 'update';
}

function chosenOf(fetched: readonly Fetched[], decision: CardDecision): Fetched[] {
  return fetched.filter(({ id }) => !decision.unchecked.includes(id));
}

function replacedBy(items: readonly Fetched[]): Map<PluginId, WorldPlugin> {
  return new Map(items.map((item) => [item.id, worldPluginOf(item.manifest, item.kind)]));
}

/**
 * 内核服务 `openatelier.shell/plugins` 里改东西的操作（需求 0254，设计第 10.4、10.6、10.8、14.3 节）。装、更新、退回、卸载
 * 马上回操作 id，下载、校验、出卡、等确认、排队换上都在后头走，进度经插件列表推；先按状态机改 `installed.json`，再让插件服务
 * 换上、撤掉（卸载反过来：先撤掉再动盘）。停用、启用只认 `installed.json` 的 `isEnabled`（出入第 6 条）。卡挂着、排队等着
 * 的时候主机上的插件可能变了：确认时、真换上之前各按现在的样子再核一遍（一审 M1）。
 */
export class PluginOperations {
  private readonly parts: PluginOperationsParts;

  constructor(parts: PluginOperationsParts) {
    this.parts = parts;
  }

  /** 检查更新（P1）：叫共用检查马上查一次，结果经插件列表推。 */
  async check(): Promise<void> {
    await this.parts.feed?.check({ isManual: true });
  }

  /**
   * 装（P2）：总清单里这几个插件，连同它们硬依赖、本机没有或不够的系统插件，下好、核过以后出一张确认卡。
   * @throws `NOT_FOUND` 总清单里没有；`CONFLICT` 已经装了、有别的操作在进行；`INVALID_INPUT` 要先更新软件、没有给这台机器的包
   */
  async install(ids: readonly PluginId[]): Promise<{ operationId: string }> {
    const state = await this.readInstalled();
    for (const id of ids) {
      if (state.plugins[id] !== undefined) {
        throw refused('CONFLICT', `已经装了 ${id}`);
      }
    }
    return this.offer(this.offeredOf(ids, state));
  }

  /**
   * 更新（P3，「全部更新」就是带上所有有新版本的）：跟装一样走，卡上写「更新」；同一个提交改过、也有新版本的一起列上，默认勾着。
   * @throws `NOT_FOUND` 总清单里没有；`INVALID_INPUT` 没装、没有新版本、要先更新软件；`CONFLICT` 有别的操作在进行
   */
  async update(ids: readonly PluginId[]): Promise<{ operationId: string }> {
    const state = await this.readInstalled();
    for (const id of ids) {
      if (!this.parts.catalog.hasUpdate(id, state)) {
        throw refused('INVALID_INPUT', `${id} 没有新版本`);
      }
    }
    const asked = this.offeredOf(ids, state);
    return this.offer([...asked, ...this.changedTogether(asked, state)]);
  }

  /**
   * 重新装一次（P15，需求 0260）：现在用的这一版加载前核出文件坏了、总清单里正好是这一版的，跟装一样下载、核过、出卡，确认后
   * 换掉坏的那份（坏的进废纸篓）。总清单里是更新的版本时出路是「更新」，不走这里。
   * @throws `NOT_FOUND` 没装、总清单里没有；`CONFLICT` 文件没坏、有别的操作在进行；`INVALID_INPUT` 总清单里是别的版本、要先更新软件
   */
  async reinstall(id: PluginId): Promise<{ operationId: string }> {
    const state = await this.readInstalled();
    const { version } = this.pluginIn(state, id).current;
    if (!this.isDamaged(id, version)) {
      throw refused('CONFLICT', `${id} ${version} 的文件没坏，不用重新装`);
    }
    const entry = this.entryOf(id);
    if (entry.version !== version) {
      throw refused('INVALID_INPUT', `总清单里的 ${id} 是 ${entry.version}，更新到它就好`);
    }
    return this.offer(this.offeredOf([id], state));
  }

  /**
   * 回到上一个版本（P7）：先出卡（写清会用不了的插件），确认后两版对调。
   * @throws `NOT_FOUND` 没装；`INVALID_INPUT` 没有上一个版本；`CONFLICT` 有别的操作在进行
   */
  async rollback(id: PluginId): Promise<{ operationId: string }> {
    const plugin = await this.installedPluginOf(id);
    if (plugin.previous === undefined) {
      throw refused('INVALID_INPUT', `${id} 没有上一个版本`);
    }
    const operation = this.parts.queue.begin([id], FIRST_STEP);
    this.runInBackground(operation, () => this.runRollback(operation, id));
    return { operationId: operation.id };
  }

  /**
   * 装回软件自带的（需求 0268，业务机制第 6.3 节）：这几个插件安装包带的那一版从种子拆出来、五关校验，出一张卡（变更
   * `restore-bundled`），确认了换上、来源记 `bundled`；自带的比现在用的旧时被换下的记成跳过的版本（卡上写明了比现在旧，不另问
   * 强制覆盖）。不下载，断网也能做完。
   * @throws `NOT_FOUND` 安装包没带它；`INVALID_INPUT` 现在用的就是自带的那一版、文件也没坏；`CONFLICT` 有别的操作在进行
   */
  async restoreBundled(ids: readonly PluginId[]): Promise<{ operationId: string }> {
    const bundled = this.parts.store.seeds;
    if (bundled === undefined) {
      throw refused('NOT_FOUND', '这个软件没带插件包');
    }
    const state = await this.readInstalled();
    const seeds: SeedPlugin[] = [];
    for (const id of ids) {
      const seed = await bundled.seedOf(id);
      if (seed === undefined) {
        throw refused('NOT_FOUND', `安装包没带 ${id}`);
      }
      const isAlreadyBundled =
        state.plugins[id]?.current.version === seed.version && !this.isDamaged(id, seed.version);
      if (isAlreadyBundled) {
        throw refused('INVALID_INPUT', `${id} 现在用的就是软件自带的 ${seed.version}`);
      }
      seeds.push(seed);
    }
    const operation = this.parts.queue.begin(ids, FIRST_STEP);
    this.runInBackground(operation, () => this.runRestore(operation, bundled, seeds));
    return { operationId: operation.id };
  }

  /**
   * 从本地导入（P4，设计第 10.9 节，需求 0256）：路径当场核（见 {@link assertImportablePath}），马上回操作 id；后头拆包、五关
   * 校验、核平台，读出是哪个插件以后才占上它，跟已有的比出七种结果之一，出卡、等确认、排队换上，来源记 `local`。拆不开、
   * 核不过的不出卡，出一条 `import-rejected` 提示。选的那个包只读，不挪不删。
   * @throws `INVALID_INPUT` 不是绝对路径、不是文件、太大；`NOT_FOUND` 不在；`PERMISSION_DENIED` 读不了
   */
  async importLocal(source: {
    readonly kind: 'path';
    readonly path: string;
  }): Promise<{ operationId: string }> {
    await assertImportablePath(source.path);
    const operation = this.parts.queue.begin([], FIRST_STEP);
    this.runInBackground(operation, () => this.runImport(operation, source.path));
    return { operationId: operation.id };
  }

  /**
   * 卸载（P12）：只给自定义插件，先出卡（带「同时把它的设置和数据移到废纸篓」）。不看它有没有别的操作，你确认时才取消它们。
   * @throws `NOT_FOUND` 没装；`PERMISSION_DENIED` 系统插件
   */
  async uninstall(id: PluginId): Promise<{ operationId: string }> {
    await this.customPluginOf(id, '系统插件不能卸载');
    const operation = this.parts.queue.begin([id], FIRST_STEP, { isAlongside: true });
    this.runInBackground(operation, () => this.runUninstall(operation, id));
    return { operationId: operation.id };
  }

  /**
   * 确认一张卡（P5）：勾掉的只能是一起改过的；卡上有装不上的原因不能确认；按现在的样子再核一遍：主机上的插件变了，卡作废、
   * 回「情况变了」；勾掉以后装不上，回 `INVALID_INPUT`、卡留着。
   * @throws `NOT_FOUND` 没有这张卡；`INVALID_INPUT` 有装不上的原因、勾掉了不能勾掉的、勾掉以后装不上；`CONFLICT` 情况变了
   */
  async confirm(
    cardId: string,
    choice: { readonly unchecked: readonly PluginId[]; readonly shouldTrashData?: boolean },
  ): Promise<void> {
    const { cards } = this.parts;
    const pending = cards.get(cardId);
    if (pending === undefined) {
      throw refused('NOT_FOUND', `没有这张确认卡：${cardId}`);
    }
    const { card } = pending;
    if (card.problems.length > 0) {
      throw refused('INVALID_INPUT', '卡上有装不上的原因，确认不了');
    }
    const optional = card.items
      .filter(({ reason }) => reason === 'changedTogether')
      .map(({ plugin }) => plugin.id);
    if (choice.unchecked.some((id) => !optional.includes(id))) {
      throw refused('INVALID_INPUT', '只有一起改过的能勾掉');
    }
    const decision = {
      unchecked: choice.unchecked,
      shouldTrashData: choice.shouldTrashData === true,
    };
    try {
      await pending.revalidate(decision);
    } catch (error) {
      if (isConflict(error)) {
        cards.reject(cardId, error);
      }
      throw error;
    }
    cards.decide(cardId, decision);
  }

  /** 取消（P6）：下载中、校验中、等确认、排队中的能取消；换上中的回 `CONFLICT`。 */
  cancel(operationId: string): void {
    this.parts.queue.cancel(operationId);
  }

  /** 市场里「不再显示」卸载过的那张卡（P14）。 */
  async dismissUninstalled(id: PluginId): Promise<void> {
    await this.record({ type: 'uninstalled-dismissed', id });
  }

  /** 关掉一条提示（P11）。 */
  dismissNotice(noticeId: string): void {
    this.parts.notices.dismiss(noticeId);
  }

  /**
   * 停用、启用（P8，第 10.6 节第 9 条）：只给官方、个人插件，经队列换上、撤掉（软件换包前队列关着时，这个调用等到它打开）。
   * 启用也改变了会跑什么，按当时真正会跑的样子走一遍整包核，过不了就拒、照旧停着（主对话 2026-12-11 定）。已经是这样的
   * 什么都不做。
   * @throws `NOT_FOUND` 没装；`PERMISSION_DENIED` 系统插件；`CONFLICT` 有别的操作在进行；`INVALID_INPUT` 启用不了（带原因）
   */
  async setEnabled(id: PluginId, isEnabled: boolean): Promise<void> {
    const plugin = await this.customPluginOf(id, '系统插件停不了');
    if (plugin.isEnabled === isEnabled) {
      return;
    }
    await this.swapNow(id, async () => {
      if (isEnabled) {
        await this.assertRunnable(id);
      }
      const change = await this.record({ type: isEnabled ? 'enabled' : 'disabled', id });
      await this.useCurrent(id, change.state);
    });
  }

  /**
   * 重新加载（P9，第 10.6 节第 11 条）：起不来自动停用的，删掉问题、重新登记；在跑的，同一版换一代重起。
   * 起不来停用的重新跑起来，跟启用一样先整包核。
   * @throws `NOT_FOUND` 没装；`INVALID_INPUT` 是你停用的（要先启用）、核不过；`CONFLICT` 有别的操作在进行
   */
  async reload(id: PluginId): Promise<void> {
    const plugin = await this.installedPluginOf(id);
    if (plugin.disabledReason === PLUGIN_DISABLED_REASONS.you) {
      throw refused('INVALID_INPUT', `插件 ${id} 是你停用的，先启用`);
    }
    await this.swapNow(id, async () => {
      const isReenabling = plugin.disabledReason === PLUGIN_DISABLED_REASONS.problem;
      if (isReenabling) {
        await this.assertRunnable(id);
      }
      const state = isReenabling
        ? (await this.record({ type: 'reloaded', id })).state
        : await this.readInstalled();
      await this.useCurrent(id, state);
    });
  }

  // 一个停着的插件要重新跑起来（启用、把起不来停用的重新加载）：按现在真正会跑的样子加上它，整包核一遍
  private async assertRunnable(id: PluginId): Promise<void> {
    const state = await this.readInstalled();
    const plugin = this.pluginIn(state, id);
    const manifest = await this.parts.store.store.manifestOf(id, plugin.current.version);
    if (manifest === undefined) {
      throw refused('NOT_FOUND', `${id} 现在这一版的文件不在了`);
    }
    const world = await this.worldOf(state, {
      replaced: new Map([[id, worldPluginOf(manifest, plugin.kind)]]),
      removed: NOTHING_REMOVED,
    });
    const problems = installProblems([id], world);
    if (problems.length > 0) {
      const reasons = problems.map(({ problem }) => problem.code).join('、');
      throw refused('INVALID_INPUT', `${id} 启用不了：${reasons}`);
    }
  }

  // 装、更新：要装的（你点的、硬依赖的系统插件）按条目列出来
  private offeredOf(ids: readonly PluginId[], state: InstalledState): Offered[] {
    const offered = new Map<PluginId, Offered>();
    for (const id of ids) {
      const entry = this.entryOf(id);
      const blockedBy = this.parts.catalog.latestOf(id, state)?.blockedBy;
      if (blockedBy !== undefined && BLOCKS_WITHOUT_CARD.includes(blockedBy.code)) {
        throw refused('INVALID_INPUT', `装不了 ${id}：${blockedBy.code}`);
      }
      offered.set(id, { id, entry, reason: 'asked' });
      for (const required of this.requiredSystemPlugins(entry, state)) {
        if (!offered.has(required.id)) {
          offered.set(required.id, required);
        }
      }
    }
    return [...offered.values()];
  }

  // 硬依赖的系统插件：本机没有或不够、总清单里有够的，作为「要一起装」列上；总清单里也没有的由整包核报出来
  private requiredSystemPlugins(entry: PluginEntry, state: InstalledState): Offered[] {
    return Object.entries(entry.requires.plugins)
      .filter(([id, required]) => {
        const version = state.plugins[id]?.current.version;
        const isEnough =
          version !== undefined && compareVersions(version, required.minVersion) >= 0;
        const offered = this.parts.catalog.entries().get(id);
        const canOffer =
          offered !== undefined && compareVersions(offered.version, required.minVersion) >= 0;
        return !required.optional && !isEnough && canOffer;
      })
      .map(([id]) => ({ id, entry: this.entryOf(id), reason: 'required' as const }));
  }

  // 更新时，别的装着的插件有新版本、跟这一批同一个提交改过的，一起列上（设计第 14.5 节）
  private changedTogether(asked: readonly Offered[], state: InstalledState): Offered[] {
    const commits = new Set(asked.flatMap(({ entry }) => [...commitsOf(entry)]));
    const askedIds = new Set(asked.map(({ id }) => id));
    return [...this.parts.catalog.entries()]
      .filter(([id, entry]) => {
        const isOther = !askedIds.has(id) && this.parts.catalog.hasUpdate(id, state);
        return isOther && [...commitsOf(entry)].some((commit) => commits.has(commit));
      })
      .map(([id, entry]) => ({ id, entry, reason: 'changedTogether' as const }));
  }

  private entryOf(id: PluginId): PluginEntry {
    const entry = this.parts.catalog.entries().get(id);
    if (entry === undefined) {
      throw refused('NOT_FOUND', `总清单里没有 ${id}`);
    }
    return entry;
  }

  private offer(offered: readonly Offered[]): { operationId: string } {
    const ids = offered.map(({ id }) => id);
    const operation = this.parts.queue.begin(ids, { kind: 'downloading', progress: 0 });
    this.runInBackground(operation, () => this.runOffer(operation, offered));
    return { operationId: operation.id };
  }

  // 后头走的那一段：取消了不算出错；别的错（含情况变了）记日志、出一条提示；结束了空出插件、列表重拼
  private runInBackground(operation: Operation, run: () => Promise<void>): void {
    const { queue, list, logger } = this.parts;
    run()
      .catch((error: unknown) => {
        if (isCanceled(error)) {
          return;
        }
        logger.warn('插件操作没做完（%s）：%s', operation.pluginIds.join('、'), causeOf(error));
        this.noteFailed(operation.pluginIds, error, operation.id);
      })
      .finally(() => {
        queue.finish(operation.id);
        list.refresh();
      });
  }

  // 带了 operationId 的是这次操作的结局（页签的步骤卡按它认，需求 0257）；一起改过的那个没下下来只是顺带说一声，不带
  private noteFailed(ids: readonly PluginId[], error: unknown, operationId?: string): void {
    const [only] = ids;
    this.parts.notices.add({
      ...(ids.length === 1 && only !== undefined ? { pluginId: only } : {}),
      ...(operationId === undefined ? {} : { operationId }),
      problem: { code: NOTICE_CODES.operationFailed, params: { cause: causeOf(error) } },
    });
  }

  private async runOffer(operation: Operation, offered: readonly Offered[]): Promise<void> {
    const fetched: Fetched[] = [];
    const problems: InstallProblem[] = [];
    try {
      for (const [index, item] of offered.entries()) {
        const result = await this.fetch(operation, item, { index, total: offered.length });
        if (result.ok) {
          const source = { origin: 'market', entry: item.entry } as const;
          fetched.push({ id: item.id, reason: item.reason, ...result.fetched, source });
        } else if (item.reason === 'changedTogether') {
          // 一起改过的那个下不下来：从卡上拿掉、出一条提示，不挡你点的那几个（一审 S9）
          this.noteFailed([item.id], new Error(result.problem.code));
        } else {
          problems.push({ id: item.id, problem: result.problem });
        }
      }
      this.parts.queue.advance(operation.id, { kind: 'verifying' });
      await this.confirmAndSwapIn(operation, fetched, problems);
    } finally {
      await this.discardLeftovers(fetched);
    }
  }

  // 装回软件自带的：逐个从种子拆出来、核过（没过的写进卡的 problems），出卡、等确认、排队换上；没换上的解开目录删掉
  private async runRestore(
    operation: Operation,
    bundled: BundledSeeds,
    seeds: readonly SeedPlugin[],
  ): Promise<void> {
    const fetched: Fetched[] = [];
    const problems: InstallProblem[] = [];
    try {
      for (const seed of seeds) {
        const result = await bundled.unpack(this.parts.store.store, seed);
        if (result.ok) {
          const { directory, manifest, kind } = result;
          const source = { origin: 'bundled' } as const;
          fetched.push({ id: seed.id, reason: 'asked', directory, manifest, kind, source });
        } else {
          problems.push({ id: seed.id, problem: result.problem });
        }
      }
      await this.confirmAndSwapIn(operation, fetched, problems);
    } finally {
      await this.discardLeftovers(fetched);
    }
  }

  // 装、更新、装回自带的共用的后半段：按现在的样子出卡、等你确认，排队换上勾着的那几个（换之前再核一遍）
  private async confirmAndSwapIn(
    operation: Operation,
    fetched: readonly Fetched[],
    problems: readonly InstallProblem[],
  ): Promise<void> {
    const revalidate = await this.offerRevalidation(fetched);
    const decision = await this.askToSwap(operation, fetched, { problems, revalidate });
    await this.parts.queue.swap(operation.id, async () => {
      await revalidate(decision);
      await this.swapIn(operation.id, chosenOf(fetched, decision));
    });
  }

  // 装、更新卡的再核：主机上的插件跟出卡时一样，按勾掉以后真要换的那几个整包核得过
  private async offerRevalidation(
    fetched: readonly Fetched[],
  ): Promise<(decision: CardDecision) => Promise<void>> {
    const fingerprint = worldFingerprintOf(await this.readInstalled());
    return async (decision) => {
      const state = await this.readInstalled();
      if (worldFingerprintOf(state) !== fingerprint) {
        throw situationChanged();
      }
      const chosen = chosenOf(fetched, decision);
      const world = await this.worldOf(state, {
        replaced: replacedBy(chosen),
        removed: NOTHING_REMOVED,
      });
      const problems = installProblems(
        chosen.map(({ id }) => id),
        world,
      );
      if (problems.length > 0) {
        const reasons = problems.map(({ id, problem }) => `${id} ${problem.code}`).join('、');
        throw refused('INVALID_INPUT', `勾掉以后装不上：${reasons}`);
      }
    };
  }

  private async fetch(
    operation: Operation,
    item: Offered,
    position: { readonly index: number; readonly total: number },
  ): Promise<
    | { ok: true; fetched: Pick<Fetched, 'directory' | 'manifest' | 'kind'> }
    | { ok: false; problem: PluginDiagnosticInfo }
  > {
    const { downloads, store, queue } = this.parts;
    const result = await fetchVerifiedPlugin({
      downloads,
      store: store.store,
      id: item.id,
      entry: item.entry,
      expectation: store.expectation,
      signal: operation.signal,
      onProgress: (received, total) => {
        const share = total > 0 ? received / total : 0;
        const progress = (position.index + share) / position.total;
        queue.advance(operation.id, { kind: 'downloading', progress });
      },
    });
    if (!result.ok) {
      return result;
    }
    const { directory, manifest, kind } = result;
    return { ok: true, fetched: { directory, manifest, kind } };
  }

  // 按现在（下载、校验完）的样子整包核、出卡、等你确认
  private async askToSwap(
    operation: Operation,
    fetched: readonly Fetched[],
    known: {
      readonly problems: readonly InstallProblem[];
      readonly revalidate: (decision: CardDecision) => Promise<void>;
    },
  ): Promise<CardDecision> {
    const state = await this.readInstalled();
    const world = await this.worldOf(state, {
      replaced: replacedBy(fetched),
      removed: NOTHING_REMOVED,
    });
    const batch = fetched.map(({ id }) => id);
    const items: CardItemInput[] = [];
    for (const item of fetched) {
      items.push(cardItemInputOf(item, state, await this.currentVersionOf(state, item.id)));
    }
    return this.offerCard(operation, {
      items,
      world,
      breaks: brokenPlugins(batch, world),
      problems: [...known.problems, ...installProblems(batch, world)],
      canTrashData: false,
      revalidate: known.revalidate,
    });
  }

  private offerCard(
    operation: Operation,
    card: Omit<Parameters<typeof confirmCardOf>[0], 'id' | 'operationId'> & {
      readonly revalidate: (decision: CardDecision) => Promise<void>;
    },
  ): Promise<CardDecision> {
    const { revalidate, ...input } = card;
    const confirmCard = confirmCardOf({ id: randomUUID(), operationId: operation.id, ...input });
    this.parts.queue.advance(operation.id, { kind: 'awaiting-confirm', cardId: confirmCard.id });
    return this.parts.cards.offer(confirmCard, revalidate, operation.signal);
  }

  // 退回、卸载卡的再核：主机上的插件跟出卡时一样；退回的那一版在现在的样子里核得过
  private async changeRevalidation(
    change: WorldChange,
  ): Promise<(decision: CardDecision) => Promise<void>> {
    const fingerprint = worldFingerprintOf(await this.readInstalled());
    return async () => {
      const state = await this.readInstalled();
      if (worldFingerprintOf(state) !== fingerprint) {
        throw situationChanged();
      }
      const world = await this.worldOf(state, change);
      if (installProblems([...change.replaced.keys()], world).length > 0) {
        throw situationChanged();
      }
    };
  }

  // 系统插件先换；放进插件仓 → 记「已登记」→ 让插件服务换上。一个没换上就停：换上了的留着，出一条「没装全」
  private async swapIn(operationId: string, chosen: readonly Fetched[]): Promise<void> {
    const done: PluginId[] = [];
    for (const item of sortedByKind(chosen)) {
      const problem = await this.swapInOne(item);
      if (problem !== undefined) {
        this.parts.notices.add({
          pluginId: item.id,
          operationId,
          problem: {
            code: NOTICE_CODES.partialInstall,
            params: { installed: done.join('、'), failed: item.id, cause: problem.code },
          },
        });
        return;
      }
      done.push(item.id);
    }
  }

  // 这一版的版本目录已经在插件仓里（同号不同内容、重新装一次）就先让开位置再放；别的直接放
  private async swapInOne(item: Fetched): Promise<PluginDiagnosticInfo | undefined> {
    const installed = (await this.readInstalled()).plugins[item.id];
    const { version } = item.manifest;
    const isSameNumber =
      installed?.current.version === version || installed?.previous?.version === version;
    if (isSameNumber) {
      return this.replaceAndUse(item);
    }
    const recorded = await this.placeAndRecord(item);
    if (!recorded.ok) {
      return recorded.problem;
    }
    const used = await this.useCurrent(item.id, recorded.state);
    await this.discardDownload(item);
    return used;
  }

  // 同号不同内容（需求 0256 出入第 9 条、一审 M1、复审 M2）、重新装一次（需求 0260）：替换的是现在用的那一版时先撤掉（照卸载，0254 一审 M4）；旧的
  // 版本目录挪进 trash-pending/ 让开位置；新的放好、记上以后才把它移进废纸篓。挪开、放、记哪一步出错，都把旧的挪回原位、照原来的记录
  // 换回来，跑的还是旧内容
  private async replaceAndUse(item: Fetched): Promise<PluginDiagnosticInfo | undefined> {
    const { store, plugins } = this.parts;
    const { id, manifest } = item;
    const before = await this.readInstalled();
    const isCurrent = before.plugins[id]?.current.version === manifest.version;
    if (isCurrent) {
      await plugins.remove(id);
    }
    let aside: string | undefined;
    let recorded: Awaited<ReturnType<PluginOperations['placeAndRecord']>>;
    try {
      aside = await store.store.setAside(id, manifest.version);
      recorded = await this.placeAndRecord(item);
    } catch (error) {
      if (aside !== undefined) {
        await store.store.putBack(id, manifest.version, aside);
      }
      await this.useCurrent(id, before);
      throw error;
    }
    const used = recorded.ok ? await this.useCurrent(id, recorded.state) : recorded.problem;
    if (aside !== undefined) {
      await this.trashReplaced(item, aside);
    }
    return used;
  }

  // 被替换的那份从 trash-pending/ 移进废纸篓；移不进就留在那里（下次启动再试）、出提示，跟卸载一个口径
  private async trashReplaced(item: Fetched, aside: string): Promise<void> {
    const { store, notices, logger } = this.parts;
    const trashed = await store.store.trashFromPending(aside);
    logger.info(
      '替换了 %s %s 的版本目录（同号不同内容、重新装一次），旧的移进了废纸篓',
      item.id,
      item.manifest.version,
    );
    if (trashed.kind === 'pending') {
      notices.add({ problem: { code: NOTICE_CODES.pendingTrash, params: { count: 1 } } });
    }
  }

  // 放进插件仓 → 记「已登记」（确认过的能力指纹、来源）；同版本号已有别的内容回 `version-conflict`。有意退回到旧的那份
  // （版本过低强制覆盖；同号不同内容替换的是上一个、它成了现在用的，一审 S2 主对话定）把被换下的记成跳过的版本，跟状态表第
  // 10 条「回到上一个版本」一个口径；按比较结果和替换的是哪一格定，不比版本号

  private async placeAndRecord(
    item: Fetched,
  ): Promise<
    | { readonly ok: true; readonly state: InstalledState }
    | { readonly ok: false; readonly problem: PluginDiagnosticInfo }
  > {
    const { id, manifest, kind } = item;
    const placed = await this.parts.store.store.place(id, manifest.version, item.directory);
    if (placed === 'conflict') {
      return {
        ok: false,
        problem: { code: 'version-conflict', params: { version: manifest.version } },
      };
    }
    const state = await this.readInstalled();
    const comparison = comparisonOf(item);
    const current = state.plugins[id]?.current.version;
    const isReplacingPrevious = comparison === 'replace' && current !== manifest.version;
    // 装回比现在用的旧的自带那份（业务机制第 6.3 节）：原来用的记成退回掉的
    const isOlderBundled =
      item.source.origin === 'bundled' &&
      current !== undefined &&
      compareVersions(manifest.version, current) < 0;
    const isDowngrade = comparison === 'downgrade' || isReplacingPrevious || isOlderBundled;
    const world = await this.worldOf(state, {
      replaced: replacedBy([item]),
      removed: NOTHING_REMOVED,
    });
    const change = await this.record({
      type: 'placed',
      id,
      version: manifest.version,
      fingerprint: manifest.fingerprint,
      kind,
      origin: item.source.origin,
      name: manifest.name,
      ...(manifest.icon === undefined ? {} : { icon: manifest.icon }),
      confirmedCapabilities: capabilityFingerprintOf(manifest, world),
      ...(isDowngrade ? { isDowngrade: true } : {}),
    });
    return { ok: true, state: change.state };
  }

  // 没换上的（取消了、没过、没勾）：解开的目录删掉，下好的包也删（你不要了，或者装完了）；本地的包不动
  private async discardLeftovers(fetched: readonly Fetched[]): Promise<void> {
    for (const item of fetched) {
      await rm(item.directory, { recursive: true, force: true });
      await this.discardDownload(item);
    }
  }

  private async discardDownload(item: Fetched): Promise<void> {
    if (item.source.origin === 'market') {
      await this.parts.downloads.discard(item.source.entry);
    }
  }

  private async runImport(operation: Operation, path: string): Promise<void> {
    const { store, downloads, queue, notices } = this.parts;
    const read = await readLocalPackage({
      path,
      store: store.store,
      expectation: store.expectation,
      platform: downloads.platform,
    });
    if (!read.ok) {
      const { code, params } = read.problem;
      notices.add({
        operationId: operation.id,
        problem: { code: NOTICE_CODES.importRejected, params: { ...params, cause: code } },
      });
      return;
    }
    const { manifest } = read;
    try {
      queue.claim(operation.id, [manifest.id]);
      // 占上以后再读记录、算比较结果：卡上的 current、确认前的再核读的都是这之后的样子（一审 S1）
      const state = await this.readInstalled();
      const comparison = importComparisonOf(state.plugins[manifest.id], manifest);
      await this.offerImport(operation, {
        id: manifest.id,
        reason: 'asked',
        directory: read.directory,
        manifest,
        kind: read.kind,
        source: { origin: 'local', path, comparison },
      });
    } finally {
      // 换上了的已经挪进插件仓；没换上的（取消、没过、没确认）删掉解开的目录。选的那个包不动
      await rm(read.directory, { recursive: true, force: true });
    }
  }

  // 出导入的卡、等确认、排队换上：「就是上一个」走退回那条边，「已经装了」卡上写明、确认不了——现在这一版的文件坏了时除外，
  // 那就是重新装一次（需求 0260）
  private async offerImport(operation: Operation, item: Fetched): Promise<void> {
    const comparison = comparisonOf(item);
    const revalidate = await this.importRevalidation(item);
    const alreadyInstalled = { id: item.id, problem: { code: 'already-installed' } };
    const isNothingToImport =
      comparison === 'installed' && !this.isDamaged(item.id, item.manifest.version);
    const decision = await this.askToSwap(operation, [item], {
      problems: isNothingToImport ? [alreadyInstalled] : [],
      revalidate,
    });
    await this.parts.queue.swap(operation.id, async () => {
      await revalidate(decision);
      await (comparison === 'previous'
        ? this.rollbackNow(item.id)
        : this.swapIn(operation.id, [item]));
    });
  }

  // 导入卡的再核：跟装、更新一样（世界指纹、整包核），另外比较结果要跟出卡时一样——世界指纹不看指纹，同号换了内容它看不出来
  private async importRevalidation(
    item: Fetched,
  ): Promise<(decision: CardDecision) => Promise<void>> {
    const revalidateWorld = await this.offerRevalidation([item]);
    return async (decision) => {
      await revalidateWorld(decision);
      const state = await this.readInstalled();
      if (importComparisonOf(state.plugins[item.id], item.manifest) !== comparisonOf(item)) {
        throw situationChanged();
      }
    };
  }

  private async runRollback(operation: Operation, id: PluginId): Promise<void> {
    const state = await this.readInstalled();
    const plugin = this.pluginIn(state, id);
    const previous = plugin.previous;
    const manifest =
      previous === undefined
        ? undefined
        : await this.parts.store.store.manifestOf(id, previous.version);
    if (previous === undefined || manifest === undefined) {
      throw refused('NOT_FOUND', `${id} 上一个版本的文件不在了`);
    }
    const rolledBack = worldPluginOf(manifest, plugin.kind);
    const change: WorldChange = { replaced: new Map([[id, rolledBack]]), removed: NOTHING_REMOVED };
    const world = await this.worldOf(state, change);
    const current = await this.currentVersionOf(state, id);
    const revalidate = await this.changeRevalidation(change);
    const decision = await this.offerCard(operation, {
      items: [
        {
          reason: 'asked',
          change: 'rollback',
          plugin: rolledBack,
          ...(current === undefined ? {} : { current }),
          changes: [],
        },
      ],
      world,
      breaks: brokenPlugins([id], world),
      problems: installProblems([id], world),
      canTrashData: false,
      revalidate,
    });
    await this.parts.queue.swap(operation.id, async () => {
      await revalidate(decision);
      await this.rollbackNow(id);
    });
  }

  // 两版对调（第 10 条）、按新记录换上：退回和导入「就是上一个」都走这里
  private async rollbackNow(id: PluginId): Promise<void> {
    const recorded = await this.record({ type: 'rolled-back', id });
    await this.useCurrent(id, recorded.state);
  }

  private async runUninstall(operation: Operation, id: PluginId): Promise<void> {
    const state = await this.readInstalled();
    const plugin = this.pluginIn(state, id);
    const manifest = await this.parts.store.store.manifestOf(id, plugin.current.version);
    const change: WorldChange = { replaced: new Map(), removed: new Set([id]) };
    const world = await this.worldOf(state, change);
    const uninstalled = manifest === undefined ? [] : [worldPluginOf(manifest, plugin.kind)];
    const revalidate = await this.changeRevalidation(change);
    const decision = await this.offerCard(operation, {
      items: uninstalled.map((item) => ({
        reason: 'asked',
        change: 'uninstall',
        plugin: item,
        changes: [],
      })),
      world,
      breaks: brokenPlugins([], world),
      problems: [],
      canTrashData: true,
      revalidate,
    });
    this.parts.queue.cancelFor(id, operation.id);
    await this.parts.queue.swap(operation.id, async () => {
      await revalidate(decision);
      const recorded = await this.uninstallNow(id, decision.shouldTrashData);
      this.noteUninstalled(operation.id, { id, plugin, pendingTrash: recorded.pendingTrash });
    });
  }

  // 先撤掉（停掉后台部分、撤掉登记），再记「卸载过」、把版本目录和数据移进废纸篓：插件还在跑时挪它的文件，它收尾时可能
  // 把密钥、状态又写回来（一审 M4）。记不上（写盘出错、installed.json 读不出）就照撤掉之前的记录把它换回来：读不出时现读只
  // 拿得到空的，换不回来
  private async uninstallNow(id: PluginId, shouldTrashData: boolean): Promise<StoreChange> {
    const before = await this.readInstalled();
    await this.parts.plugins.remove(id);
    const at = new Date(this.parts.timers.now()).toISOString();
    try {
      return await this.record({ type: 'uninstalled', id, shouldTrashData, at });
    } catch (error) {
      await this.useCurrent(id, before);
      throw error;
    }
  }

  private noteUninstalled(
    operationId: string,
    uninstalled: {
      readonly id: PluginId;
      readonly plugin: InstalledPlugin;
      readonly pendingTrash: number;
    },
  ): void {
    const { id, plugin, pendingTrash } = uninstalled;
    const { notices } = this.parts;
    notices.add({
      pluginId: id,
      operationId,
      problem: {
        code: NOTICE_CODES.uninstalled,
        params: { kind: plugin.kind, version: plugin.current.version },
      },
    });
    if (pendingTrash > 0) {
      notices.add({
        problem: { code: NOTICE_CODES.pendingTrash, params: { count: pendingTrash } },
      });
    }
  }

  // 停用、启用、重新加载：也占着这个插件、经队列换（软件换包前关着时等着）
  private async swapNow(id: PluginId, task: () => Promise<void>): Promise<void> {
    const { queue, list } = this.parts;
    const operation = queue.begin([id], FIRST_STEP);
    try {
      await queue.swap(operation.id, task);
    } finally {
      queue.finish(operation.id);
      list.refresh();
    }
  }

  // 换上以后的样子：装着、启用的（现在用的那一版）换掉 `replaced` 的、去掉 `removed` 的，加上新装的。停用着的不算：它不提供
  // 服务、不开口子（一审 S2）
  private async worldOf(state: InstalledState, change: WorldChange): Promise<WorldPlugin[]> {
    const world = new Map(change.replaced);
    for (const [id, plugin] of Object.entries(state.plugins)) {
      const isLeftOut = world.has(id) || change.removed.has(id) || !plugin.isEnabled;
      if (isLeftOut) {
        continue;
      }
      const manifest = await this.parts.store.store.manifestOf(id, plugin.current.version);
      if (manifest !== undefined) {
        world.set(id, worldPluginOf(manifest, plugin.kind));
      }
    }
    return [...world.values()];
  }

  private async currentVersionOf(state: InstalledState, id: PluginId) {
    const plugin = state.plugins[id];
    if (plugin === undefined) {
      return undefined;
    }
    const manifest = await this.parts.store.store.manifestOf(id, plugin.current.version);
    return manifest === undefined
      ? undefined
      : { manifest, confirmedCapabilities: plugin.current.confirmedCapabilities };
  }

  /**
   * 按 `installed.json` 让插件服务换上这个插件现在用的那一版：停用着的（你停的、起不来停的）只撤掉、不起（一审 M3）。
   * 换上、退回、启用、重新加载都只走这一处。回起不来的原因。
   */
  private async useCurrent(
    id: PluginId,
    state: InstalledState,
  ): Promise<PluginDiagnosticInfo | undefined> {
    const plugin = state.plugins[id];
    if (plugin === undefined || !plugin.isEnabled) {
      await this.parts.plugins.remove(id);
      return undefined;
    }
    const { kind, origin } = plugin;
    const used = await this.parts.plugins.useStoreVersion(id, {
      kind,
      origin,
      version: plugin.current.version,
    });
    return used.ok ? undefined : used.problem;
  }

  // 记不上（installed.json 读不出）就不往下走：不然运行时跟记录对不上（一审 S1）
  private async record(event: StoreEvent): Promise<StoreChange> {
    const { store, dataLocators } = this.parts.store;
    const change = await store.apply([event], dataLocators);
    if (!change.isRecorded) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '插件仓的记录读不出，先重启软件' });
    }
    this.parts.list.refresh();
    return change;
  }

  // 这一版（现在用的那一版）加载前核出文件坏了（插件服务那张表，需求 0260）
  private isDamaged(id: PluginId, version: string): boolean {
    const loadProblem = currentLoadProblemOf(this.parts.plugins.loadProblems(), id, version);
    return loadProblem !== undefined && isDamage(loadProblem.problem);
  }

  private async readInstalled(): Promise<InstalledState> {
    return (await this.parts.store.store.read()).state;
  }

  private pluginIn(state: InstalledState, id: PluginId): InstalledPlugin {
    const plugin = state.plugins[id];
    if (plugin === undefined) {
      throw refused('NOT_FOUND', `没装插件 ${id}`);
    }
    return plugin;
  }

  private async installedPluginOf(id: PluginId): Promise<InstalledPlugin> {
    return this.pluginIn(await this.readInstalled(), id);
  }

  // 停用、卸载只给自定义插件
  private async customPluginOf(id: PluginId, refusal: string): Promise<InstalledPlugin> {
    const plugin = await this.installedPluginOf(id);
    if (plugin.kind === 'system') {
      throw new RemoteError({ code: 'PERMISSION_DENIED', message: `${refusal}：${id}` });
    }
    return plugin;
  }
}
