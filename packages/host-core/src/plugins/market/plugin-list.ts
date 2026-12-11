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
import type { InstalledState } from '../store/installed-record.ts';
import type { PluginStore } from '../store/plugin-store.ts';
import { capabilityLinesOf } from './confirm-cards.ts';
import { requirementProblems, worldPluginOf, type WorldPlugin } from './install-checks.ts';
import type { Operation, OperationQueue } from './operation-queue.ts';
import type { PluginCatalog } from './plugin-catalog.ts';
import { derivedNoticesOf, NOTICE_CODES, type PluginNotices } from './plugin-notices.ts';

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
  readonly isRegistered: boolean;
  readonly activation?: PluginActivation;
  readonly capability?: CapabilityReport;
  readonly operation?: Operation;
  /** 装着的插件（换上以后的样子就是现在）：算 `waiting`、`incompatible`、能力行。 */
  readonly world: readonly WorldPlugin[];
}

// 要的服务没人提供算「等待」，别的对不上（版本不够、不给用、口子不在）算「不兼容」
const WAITING_CODES: readonly string[] = ['service-missing'];

function stateOf(view: PluginView): PluginListState {
  const { installed, manifest } = view;
  if (view.operation?.step.kind === 'swapping') {
    return 'updating';
  }
  if (installed === undefined) {
    return 'running';
  }
  if (!installed.isEnabled) {
    return 'disabled';
  }
  if (manifest === undefined || !view.isRegistered) {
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

function installedFieldsOf(installed: InstalledPlugin | undefined): Record<string, unknown> {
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
    problem: installed.problem,
    fallback: installed.fallback,
  };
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
      ...installedFieldsOf(view.installed),
      bundledVersion: null,
      latest: view.latest,
      hasUpdate: view.hasUpdate,
      withdrawn: view.withdrawn,
      uninstalled: uninstalledFieldOf(view),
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

/** 拼插件列表要的东西。 */
export interface PluginListParts {
  readonly hostId: HostId;
  readonly app: PluginList['app'];
  readonly store: Pick<PluginStore, 'read' | 'manifestOf'>;
  readonly catalog: PluginCatalog;
  readonly runtime: {
    readonly isRegistered: (id: PluginId) => boolean;
    readonly activationOf: (id: PluginId) => PluginActivation | undefined;
    readonly capabilityOf: (id: PluginId) => CapabilityReport | undefined;
    readonly onRegistryChange: (listener: () => void) => () => void;
  };
  readonly queue: OperationQueue;
  readonly notices: PluginNotices;
  readonly now: () => number;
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
    const plugins = [...ids].map((id) =>
      marketPluginOf(this.viewOf(id, { state, manifests, world })),
    );
    return {
      hostId: parts.hostId,
      app: parts.app,
      index: parts.catalog.indexStatus(),
      plugins,
      notices: parts.notices.current([
        ...derivedNoticesOf(state, parts.catalog),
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
      runtime.onRegistryChange(notify),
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
    },
  ): PluginView {
    const { catalog, runtime, queue } = this.parts;
    const installed = known.state.plugins[id];
    const manifest = known.manifests.get(id);
    const uninstalled = known.state.uninstalled[id];
    const entry = catalog.entries().get(id);
    const withdrawn =
      installed === undefined ? undefined : catalog.withdrawalOf(id, installed.current.version);
    const activation = runtime.activationOf(id);
    const capability = runtime.capabilityOf(id);
    const operation = queue.operationOf(id);
    return {
      id,
      ...(installed === undefined ? {} : { installed }),
      ...(manifest === undefined ? {} : { manifest }),
      ...(uninstalled === undefined ? {} : { uninstalled }),
      ...(entry === undefined ? {} : { entry }),
      latest: catalog.latestOf(id, known.state),
      hasUpdate: catalog.hasUpdate(id, known.state),
      ...(withdrawn === undefined ? {} : { withdrawn }),
      isRegistered: runtime.isRegistered(id),
      ...(activation === undefined ? {} : { activation }),
      ...(capability === undefined ? {} : { capability }),
      ...(operation === undefined ? {} : { operation }),
      world: known.world,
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
