import {
  marketPluginSchema,
  type CapabilityReport,
  type HostId,
  type LatestPlugin,
  type MarketPlugin,
  type PluginActivation,
  type PluginEntry,
  type PluginId,
  type PluginList,
  type PluginListChanges,
  type PluginListState,
  type PluginNotice,
  type ProductManifest,
} from '@openatelier/protocol';
import type { Logger } from 'cordis';
import type { BundledSeeds } from '../seeds/bundled-seeds.ts';
import type { InstalledState } from '../store/installed-record.ts';
import type { PluginStore } from '../store/plugin-store.ts';
import { capabilityLinesOf } from './confirm-cards.ts';
import { requirementProblems, worldPluginOf, type WorldPlugin } from './install-checks.ts';
import type { Operation, OperationQueue } from './operation-queue.ts';
import type { PluginCatalog } from './plugin-catalog.ts';
import { currentLoadProblemOf, isDamage, type LoadProblem } from '../plugin-candidates.ts';
import type { RunningProblem } from '../plugin-service.ts';
import {
  damagedNoticesOf,
  derivedNoticesOf,
  NOTICE_CODES,
  type PluginNotices,
} from './plugin-notices.ts';

type InstalledPlugin = InstalledState['plugins'][string];
type UninstalledPlugin = InstalledState['uninstalled'][string];

/** 拼插件列表里一条要的东西：装着的这一版、总清单里的、卸载过的记录、跑没跑、进行中的操作。 */
export interface PluginView {
  readonly id: PluginId;
  readonly installed?: InstalledPlugin;
  /** 装着的这一版的产物清单。 */
  readonly manifest?: ProductManifest;
  readonly uninstalled?: UninstalledPlugin;
  readonly entry?: PluginEntry;
  readonly latest: LatestPlugin | null;
  /** 总清单里有比现在用的新、又不是跳过的那一版（`PluginCatalog.hasUpdate`，需求 0257）。 */
  readonly hasUpdate: boolean;
  readonly withdrawn?: { readonly reason: string; readonly at: string };
  /** 现在用的这一版加载前没核过的原因（插件服务那张表里的，需求 0260）。 */
  readonly loadProblem?: LoadProblem;
  /** 开发版里被同 id 的仓库插件顶替着：插件仓里这份先不加载（设计第 14.4 节，需求 0260）。 */
  readonly isShadowedByRepo: boolean;
  /** 登记着、运行中的问题：`shared.js` 登记不上、往口子里插的条目被拒（需求 0262）。 */
  readonly runningProblem?: RunningProblem;
  readonly activation?: PluginActivation;
  /** 以安全模式启动、这一类插件这次没起（需求 0267）。 */
  readonly isHeldBySafeMode: boolean;
  readonly capability?: CapabilityReport;
  readonly operation?: Operation;
  /** 装着的插件（换上以后的样子就是现在）：算 `waiting`、`incompatible`、能力行。 */
  readonly world: readonly WorldPlugin[];
  /** 这个软件的安装包带的那一版（需求 0268）。 */
  readonly bundledVersion?: string;
}

// 要的服务没人提供算「等待」，别的对不上（版本不够、不给用、口子不在）算「不兼容」
const WAITING_CODES: readonly string[] = ['service-missing'];

// 安全模式挡着时写成「安全模式下没启动」的：本来会跑、会等服务的
const HELD_STATES: ReadonlySet<PluginListState> = new Set(['running', 'waiting']);

function stateOf(view: PluginView): PluginListState {
  const { installed } = view;
  if (view.operation?.step.kind === 'swapping') {
    return 'updating';
  }
  if (installed === undefined) {
    return 'running';
  }
  if (view.isShadowedByRepo) {
    return 'shadowed';
  }
  if (!installed.isEnabled) {
    return 'disabled';
  }
  const loadState = loadStateOf(view, installed);
  // 安全模式下照实写坏在哪（文件被改过、对不上）；本来能跑、在等服务的才写「安全模式下没启动」（需求 0267 一审 S3）
  return view.isHeldBySafeMode && HELD_STATES.has(loadState) ? 'safe-mode' : loadState;
}

// 装着、启用、没被顶替的这一版能不能跑：加载前没核过（文件坏了、接口级别对不上）、版本目录读不出、要的对不上（等服务、不兼容）
function loadStateOf(view: PluginView, installed: InstalledPlugin): PluginListState {
  const { manifest } = view;
  if (view.loadProblem !== undefined) {
    return isDamage(view.loadProblem.problem) ? 'damaged' : 'incompatible';
  }
  if (manifest === undefined) {
    return 'damaged';
  }
  const problems = requirementProblems(worldPluginOf(manifest, installed.kind), view.world);
  if (problems.length === 0) {
    return 'running';
  }
  return problems.every(({ code }) => WAITING_CODES.includes(code)) ? 'waiting' : 'incompatible';
}

// 是谁：装着的读它的产物清单，没装的读总清单，都没有的（卸载过的个人插件）读卸载记录
function describedBy(view: PluginView): Record<string, unknown> {
  const { manifest, uninstalled } = view;
  const source = manifest ?? view.entry;
  if (source === undefined) {
    return { name: uninstalled?.name ?? view.id, icon: uninstalled?.icon, categories: [] };
  }
  return {
    name: source.name,
    description: source.description,
    icon: source.icon,
    categories: [...source.categories],
    author: manifest?.author,
    homepage: manifest?.homepage,
    license: manifest?.license,
  };
}

// 界面系统插件担的角色（需求 0279）：装着的看自己的产物清单，没装的看总清单条目
function roleOf(view: PluginView): string | undefined {
  return view.manifest === undefined ? view.entry?.role : view.manifest.uiRole;
}

function contributesOf(view: PluginView): MarketPlugin['contributes'] {
  const { manifest, entry } = view;
  if (manifest === undefined) {
    return {
      cardTypes: [],
      commands: 0,
      services: entry?.provides.services.map(({ name }) => name) ?? [],
      extensionPoints: entry?.provides.extensionPoints.map(({ name }) => name) ?? [],
      extensions: {},
    };
  }
  const { registrations } = manifest;
  return {
    cardTypes: registrations.cardTypes.map(({ id }) => id),
    commands: registrations.commands.length,
    services: registrations.services.map(({ name }) => name),
    extensionPoints: registrations.extensionPoints.map(({ name }) => name),
    extensions: Object.fromEntries(
      Object.entries(registrations.extensions).map(([point, items]) => [point, items.length]),
    ),
  };
}

function serviceRequirementsOf(
  services: Readonly<Record<string, string | { readonly version: string }>>,
): MarketPlugin['requires']['services'] {
  return Object.fromEntries(
    Object.entries(services).map(([name, requirement]) => [
      name,
      typeof requirement === 'string'
        ? { version: requirement, optional: false }
        : { version: requirement.version, optional: true },
    ]),
  );
}

// 在用的这一版要什么：装着的只看它自己的产物清单，不拿总清单里别的版本的条目来填；没装的看总清单那一版
function requiresOf(view: PluginView): MarketPlugin['requires'] {
  const { manifest, entry } = view;
  if (manifest !== undefined) {
    return {
      services: serviceRequirementsOf(manifest.requires?.services ?? {}),
      extensionPoints: { ...manifest.requires?.extensionPoints },
      plugins: {},
    };
  }
  return {
    services: serviceRequirementsOf(entry?.requires.services ?? {}),
    extensionPoints: {},
    plugins: { ...entry?.requires.plugins },
  };
}

function installedFieldsOf(view: PluginView): Record<string, unknown> {
  const { installed, loadProblem, runningProblem } = view;
  if (installed === undefined) {
    return { isTrial: false, isEnabled: false };
  }
  return {
    origin: installed.origin,
    version: installed.current.version,
    previousVersion: installed.previous?.version,
    skippedVersion: installed.skipped,
    isTrial: installed.trial !== undefined,
    isEnabled: installed.isEnabled,
    disabledReason: installed.disabledReason,
    problem: installed.problem ?? loadProblemFieldOf(loadProblem) ?? runningProblem,
    fallback: installed.fallback,
  };
}

// 加载前没核过的原因跟起不来的一样写进 `problem`（详情的状态按它写）
function loadProblemFieldOf(
  loadProblem: LoadProblem | undefined,
): Record<string, unknown> | undefined {
  return loadProblem === undefined ? undefined : { ...loadProblem.problem, at: loadProblem.at };
}

function operationFieldOf(operation: Operation | undefined): Record<string, unknown> | undefined {
  if (operation === undefined) {
    return undefined;
  }
  const { step } = operation;
  return {
    id: operation.id,
    kind: step.kind,
    progress: step.kind === 'downloading' ? step.progress : undefined,
    cardId: step.kind === 'awaiting-confirm' ? step.cardId : undefined,
  };
}

function partsOf(view: PluginView): Record<string, boolean> {
  const { manifest, entry } = view;
  if (manifest !== undefined) {
    return {
      hasPage: manifest.parts.includes('page'),
      hasHost: manifest.parts.includes('host'),
      hasNative: manifest.hasNative,
    };
  }
  return {
    hasPage: entry?.hasPage === true,
    hasHost: entry?.hasHost === true,
    hasNative: entry?.hasNative === true,
  };
}

// 卸载过、现在没装的才带「以前装过」
function uninstalledFieldOf(view: PluginView): Record<string, string> | undefined {
  const { uninstalled } = view;
  if (view.installed !== undefined || uninstalled === undefined) {
    return undefined;
  }
  return { lastVersion: uninstalled.lastVersion, at: uninstalled.at };
}

function kindOf(view: PluginView): string {
  return view.installed?.kind ?? view.entry?.kind ?? view.uninstalled?.kind ?? 'personal';
}

function capabilitiesOf(view: PluginView): readonly unknown[] {
  const { manifest } = view;
  if (manifest === undefined) {
    return view.latest?.capabilities ?? [];
  }
  return capabilityLinesOf(manifest, view.world);
}

/**
 * 插件列表里的一条（需求 0254 A13，设计第 14.4 节），推出去之前照 schema 核一遍（没有的字段不带）。没装的（总清单里看得到的、
 * 卸载过的）`state` 是 `running`、没有 `version`，页面按有没有 `version` 认装没装。
 */
export function marketPluginOf(view: PluginView): MarketPlugin {
  return marketPluginSchema.parse(
    withoutMissing({
      id: view.id,
      ...describedBy(view),
      kind: kindOf(view),
      role: roleOf(view),
      ...installedFieldsOf(view),
      bundledVersion: view.bundledVersion ?? null,
      latest: view.latest,
      hasUpdate: view.hasUpdate,
      withdrawn: view.withdrawn,
      uninstalled: uninstalledFieldOf(view),
      shadowedBy: view.isShadowedByRepo && view.installed !== undefined ? 'repo' : undefined,
      state: stateOf(view),
      activation: view.activation ?? 'registered',
      operation: operationFieldOf(view.operation),
      ...partsOf(view),
      capability: view.capability,
      contributes: contributesOf(view),
      requires: requiresOf(view),
      capabilities: capabilitiesOf(view),
      changes: view.manifest?.changes ?? view.entry?.changes ?? [],
    }),
  );
}

// 没有的字段（值是 undefined）一层层去掉：推出去的就是线上的样子，比增量也不受它影响
function withoutMissing(value: Record<string, unknown>): unknown {
  return JSON.parse(JSON.stringify(value));
}

function byId(plugins: readonly MarketPlugin[]): Map<string, string> {
  return new Map(plugins.map((plugin) => [plugin.id, JSON.stringify(plugin)]));
}

/** 两份插件列表之间的增量：整条变了的、不在了的；`app`、`index`、`notices` 变了整个给。没变是 undefined。 */
export function listChangesOf(
  before: PluginList,
  after: PluginList,
): PluginListChanges | undefined {
  const previous = byId(before.plugins);
  const changed = after.plugins.filter(
    (plugin) => previous.get(plugin.id) !== JSON.stringify(plugin),
  );
  const remaining = new Set(after.plugins.map(({ id }) => id));
  const removed = before.plugins.map(({ id }) => id).filter((id) => !remaining.has(id));
  const isSame = (key: 'app' | 'index' | 'notices') =>
    JSON.stringify(before[key]) === JSON.stringify(after[key]);
  const wholes = {
    ...(isSame('app') ? {} : { app: after.app }),
    ...(isSame('index') ? {} : { index: after.index }),
    ...(isSame('notices') ? {} : { notices: after.notices }),
  };
  const isEmpty = changed.length === 0 && removed.length === 0 && Object.keys(wholes).length === 0;
  return isEmpty ? undefined : { ...wholes, changed, removed };
}

// 插件服务记的加载前没核过的，只认还是现在用的那一版的（换回、重装以后那一条就不算了）
function currentLoadProblemsOf(
  state: InstalledState,
  loadProblems: readonly LoadProblem[],
): Map<PluginId, LoadProblem> {
  const current = Object.entries(state.plugins).flatMap(([id, plugin]) => {
    const loadProblem = currentLoadProblemOf(loadProblems, id, plugin.current.version);
    return loadProblem === undefined ? [] : [[id, loadProblem] as const];
  });
  return new Map(current);
}

/** 拼插件列表要的东西。 */
interface PluginListParts {
  readonly hostId: HostId;
  readonly app: PluginList['app'];
  /** 插件从哪来，写给人看（需求 0300）。 */
  readonly source: string;
  readonly store: Pick<PluginStore, 'read' | 'manifestOf' | 'ensureStaging' | 'paths'>;
  readonly catalog: PluginCatalog;
  readonly runtime: {
    /** 加载前没核过的（插件服务那张表，需求 0260）。 */
    readonly loadProblems: () => readonly LoadProblem[];
    /** 跑的是仓库插件（开发版里顶替插件仓那份，需求 0260）。 */
    readonly isShadowedByRepo: (id: PluginId) => boolean;
    /** 登记着、运行中的问题（插件服务的，需求 0262）。 */
    readonly runningProblemOf: (id: PluginId) => RunningProblem | undefined;
    readonly activationOf: (id: PluginId) => PluginActivation | undefined;
    /** 以安全模式启动时这一类插件没起（需求 0267）。 */
    readonly isHeldBySafeMode: (kind: InstalledPlugin['kind']) => boolean;
    readonly capabilityOf: (id: PluginId) => CapabilityReport | undefined;
    /** 注册表、加载前没核过的、运行中的问题、只有前端的插件在不在用（需求 0298）变了。 */
    readonly onChange: (listener: () => void) => () => void;
  };
  readonly queue: OperationQueue;
  readonly notices: PluginNotices;
  readonly now: () => number;
  /** 安装包带的插件包（需求 0268）；没带是 undefined。 */
  readonly seeds: Pick<BundledSeeds, 'verifiedVersions'> | undefined;
}

// 安装包带的、核得过的每个插件是哪一版（需求 0271）；没带、种子清单核不过是空的
function bundledVersionsOf(parts: PluginListParts): Promise<ReadonlyMap<PluginId, string>> {
  return parts.seeds?.verifiedVersions(parts.store) ?? Promise.resolve(new Map());
}

/**
 * 「界面插件」页签订的 `list` 话题的来源（需求 0254 A13）：按 `installed.json`、检索、插件服务、操作队列、提示现拼整份；这几样
 * 变了（或者操作改完 `installed.json` 调 {@link refresh}）就通知。
 */
export class PluginListSource {
  private readonly parts: PluginListParts;
  private readonly listeners = new Set<() => void>();
  private heldSince: string | undefined;

  constructor(parts: PluginListParts) {
    this.parts = parts;
  }

  /**
   * 现在的整份。
   * @throws 读不了 `installed.json`、版本目录时（系统错误原样抛）
   */
  async snapshot(): Promise<PluginList> {
    const { parts } = this;
    const { state } = await parts.store.read();
    const manifests = await this.manifestsOf(state);
    const world = [...manifests].map(([id, manifest]) =>
      worldPluginOf(manifest, state.plugins[id]?.kind ?? 'personal'),
    );
    const ids = new Set([
      ...Object.keys(state.plugins),
      ...parts.catalog.entries().keys(),
      ...Object.keys(state.uninstalled),
    ]);
    const loadProblems = currentLoadProblemsOf(state, parts.runtime.loadProblems());
    const bundledVersions = await bundledVersionsOf(parts);
    const plugins = [...ids].map((id) =>
      marketPluginOf(this.viewOf(id, { state, manifests, world, loadProblems, bundledVersions })),
    );
    return {
      hostId: parts.hostId,
      app: parts.app,
      index: parts.catalog.indexStatus(),
      source: parts.source,
      plugins,
      notices: parts.notices.current([
        ...derivedNoticesOf(state, parts.catalog),
        ...damagedNoticesOf([...loadProblems.values()]),
        ...this.holdNotices(),
      ]),
    };
  }

  /** 来源变了就调；回取消的函数。 */
  onChange(listener: () => void): () => void {
    const { catalog, queue, notices, runtime } = this.parts;
    const notify = (): void => listener();
    this.listeners.add(notify);
    const stops = [
      catalog.onChange(notify),
      queue.onChange(notify),
      notices.onChange(notify),
      runtime.onChange(notify),
    ];
    return () => {
      this.listeners.delete(notify);
      for (const stop of stops) {
        stop();
      }
    };
  }

  /** `installed.json` 改过了（操作做完）：叫订的一方重拼。 */
  refresh(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private async manifestsOf(state: InstalledState): Promise<Map<PluginId, ProductManifest>> {
    const manifests = new Map<PluginId, ProductManifest>();
    for (const [id, plugin] of Object.entries(state.plugins)) {
      const manifest = await this.parts.store.manifestOf(id, plugin.current.version);
      if (manifest !== undefined) {
        manifests.set(id, manifest);
      }
    }
    return manifests;
  }

  private viewOf(
    id: PluginId,
    known: {
      readonly state: InstalledState;
      readonly manifests: ReadonlyMap<PluginId, ProductManifest>;
      readonly world: readonly WorldPlugin[];
      readonly loadProblems: ReadonlyMap<PluginId, LoadProblem>;
      readonly bundledVersions: ReadonlyMap<PluginId, string>;
    },
  ): PluginView {
    const { catalog } = this.parts;
    const installed = known.state.plugins[id];
    const manifest = known.manifests.get(id);
    const uninstalled = known.state.uninstalled[id];
    const entry = catalog.entries().get(id);
    const withdrawn =
      installed === undefined ? undefined : catalog.withdrawalOf(id, installed.current.version);
    const bundledVersion = known.bundledVersions.get(id);
    return {
      id,
      ...(installed === undefined ? {} : { installed }),
      ...(manifest === undefined ? {} : { manifest }),
      ...(uninstalled === undefined ? {} : { uninstalled }),
      ...(entry === undefined ? {} : { entry }),
      latest: catalog.latestOf(id, known.state),
      hasUpdate: catalog.hasUpdate(id, known.state),
      ...(withdrawn === undefined ? {} : { withdrawn }),
      isHeldBySafeMode:
        installed !== undefined && this.parts.runtime.isHeldBySafeMode(installed.kind),
      ...this.runningOf(id, known.loadProblems),
      world: known.world,
      ...(bundledVersion === undefined ? {} : { bundledVersion }),
    };
  }

  // 它这会儿在这台主机上怎么样：加载前没核过的原因、运行中的问题、跑没跑、能力、进行中的操作
  private runningOf(
    id: PluginId,
    loadProblems: ReadonlyMap<PluginId, LoadProblem>,
  ): Pick<
    PluginView,
    | 'loadProblem'
    | 'runningProblem'
    | 'isShadowedByRepo'
    | 'activation'
    | 'capability'
    | 'operation'
  > {
    const { runtime, queue } = this.parts;
    const loadProblem = loadProblems.get(id);
    const runningProblem = runtime.runningProblemOf(id);
    const activation = runtime.activationOf(id);
    const capability = runtime.capabilityOf(id);
    const operation = queue.operationOf(id);
    return {
      ...(loadProblem === undefined ? {} : { loadProblem }),
      ...(runningProblem === undefined ? {} : { runningProblem }),
      isShadowedByRepo: runtime.isShadowedByRepo(id),
      ...(activation === undefined ? {} : { activation }),
      ...(capability === undefined ? {} : { capability }),
      ...(operation === undefined ? {} : { operation }),
    };
  }

  // 队列关着（软件正在更新）时出一条；从看到关上那一刻算时间。id 带上这个时刻：关掉的只是这一次，下次关上照样出（一审 S5）
  private holdNotices(): PluginNotice[] {
    if (!this.parts.queue.isHeld()) {
      this.heldSince = undefined;
      return [];
    }
    this.heldSince ??= new Date(this.parts.now()).toISOString();
    const code = NOTICE_CODES.appUpdating;
    return [{ id: `${code}:${this.heldSince}`, problem: { code, at: this.heldSince } }];
  }
}

/**
 * 订插件列表（`openatelier.shell/plugins` 的 `list` 话题）：开场整份，之后来源一变就重拼、推增量。先挂上监听再拼开场，拼开场那会儿的变化不会丢（一审 S3）：记成「还有一次
 * 没拼」，开场拼好以后补拼一次。重拼时又变了的也只记这一个标记，拼完看标记再拼一次，不往后排一长串（需求 0262：下载进度一块
 * 一报时，每次都排一次读盘重拼会越排越长）。
 */
export async function watchPluginList(
  list: Pick<PluginListSource, 'snapshot' | 'onChange'>,
  push: (changes: PluginListChanges) => void,
  logger: Pick<Logger, 'warn'>,
): Promise<{ opening: PluginList; dispose: () => void }> {
  let reported: PluginList | undefined;
  let isStale = false;
  let isRebuilding = false;
  const rebuild = async (): Promise<void> => {
    isRebuilding = true;
    while (isStale && reported !== undefined) {
      isStale = false;
      const before: PluginList = reported;
      let next: PluginList;
      try {
        next = await list.snapshot();
      } catch (error) {
        // 这一次拼不出（读盘出错）不挡后面的：下一次变化再拼
        logger.warn('插件列表这次没拼出来，等下一次变化再拼：%s', String(error));
        continue;
      }
      reported = next;
      const changes = listChangesOf(before, next);
      if (changes === undefined) {
        continue;
      }
      try {
        push(changes);
      } catch (error) {
        // 推给订阅方出错（订阅已经断了这种）是那一头的事，不挡后面的重拼
        logger.warn('插件列表的增量没推出去：%s', String(error));
      }
    }
    isRebuilding = false;
  };
  const dispose = list.onChange(() => {
    isStale = true;
    if (!isRebuilding && reported !== undefined) {
      void rebuild();
    }
  });
  try {
    reported = await list.snapshot();
  } catch (error) {
    dispose();
    throw error;
  }
  const opening = reported;
  if (isStale) {
    void rebuild();
  }
  return { opening, dispose };
}
