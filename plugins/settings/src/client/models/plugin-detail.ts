import {
  compareVersions,
  KERNEL_CONTRACTS,
  PLUGIN_DISABLED_REASONS,
  type AppChange,
  type CapabilityLine,
  type ConfirmCard,
  type DisplayText,
  type MarketPlugin,
  type PluginDiagnosticInfo,
  type PluginList,
} from '@openatelier/sdk';
import {
  cardContextOf,
  installedCardOf,
  isInstalled,
  repairOf,
  type PluginCardView,
} from './plugin-cards.ts';
import { noticesOf, type NoticeView } from './plugin-notices.ts';
import { stepCardOf, type StepTracking } from './plugin-steps.ts';

/*
 * 一个插件的详情（需求 0257，设置定稿第 4.4.6 节）：骨架里有数据的那几节、卸载和停用前原处展开的那一块都在这里算好，视图只照着
 * 画。纯函数。
 */

/** 信任说明（设计第 14.5 节）：有前端部分、有后台部分、不是官方插件，各一句。 */
type TrustLine = 'page-code' | 'host-code' | 'not-official';

/** 详情的「要求」里一行：要的系统插件第几版、要的服务第几版，现在满足没有。 */
interface RequirementLine {
  readonly kind: 'plugin' | 'service';
  readonly name: string;
  readonly wanted: string;
  readonly isOptional: boolean;
  /** 本机装着、版本够；服务看有没有装着的插件提供它。 */
  readonly isMet: boolean;
}

/** 「它会往软件里加什么」的一行：卡片种类、命令几条，提供的服务、开的口子、插进的口子的名字。 */
type ContributeLine =
  | { readonly kind: 'cards' | 'commands'; readonly count: number }
  | { readonly kind: 'services' | 'points' | 'extensions'; readonly names: readonly string[] };

/** 卸载那一块（定稿第 4.4.8 节）：没展开是「卸载…」；展开以后在准备、能确认、在卸、卸完了、没做成；系统插件只写一句不能卸载。 */
type UninstallStep = 'system' | 'idle' | 'preparing' | 'ready' | 'confirming' | 'done' | 'failed';

/** 卸载那一块要画的。 */
interface UninstallView {
  readonly step: UninstallStep;
  /** 个人插件的说明不同：之后市场里留一张「以前装过」的卡。 */
  readonly isPersonal: boolean;
  /** 进废纸篓的是哪一版。 */
  readonly version: string;
  /** 卸载以后会用不了的插件（确认卡给的）。 */
  readonly breaks: readonly DisplayText[];
  readonly shouldTrashData: boolean;
  /** 「卸载」点得了：确认卡到了、还没点过。 */
  readonly canConfirm: boolean;
  /** 没做成的原因。 */
  readonly problem: PluginDiagnosticInfo | undefined;
}

/** 停用前在原处展开说的影响（定稿第 4.4.8 节）；没有影响时直接停用，不展开。 */
export interface DisableImpact {
  /** 它有卡片种类：画布上它的卡变成「需要插件（已停用）」，内容留着，启用后自动画回来。 */
  readonly hasCards: boolean;
  /** 别的插件用着它：停了它，这些也用不了。 */
  readonly usedBy: readonly DisplayText[];
}

/** 头上的主按钮：更新到 x、安装 x、重新装 x（文件被改过，需求 0260）；连不上时灰着。 */
interface HeadPrimary {
  readonly kind: 'update' | 'install' | 'reinstall';
  readonly version: string;
  readonly isEnabled: boolean;
}

/** 详情显示什么；插件不在列表里了是 null。 */
export interface PluginDetailView {
  readonly id: string;
  readonly card: PluginCardView;
  readonly head: {
    readonly primary: HeadPrimary | null;
    /** 自定义插件的开关；系统插件、正在做操作的没有。 */
    readonly toggle: { readonly isOn: boolean } | null;
  };
  /** 这个插件的提示（有问题、改用兜底的那份、撤回）；已经在详情里了，不带「看详情」。 */
  readonly notices: readonly NoticeView[];
  readonly status: {
    /** 按它选状态的话（`cardStatus:<它>`），正常在跑是 `null`。 */
    readonly status: string | null;
    readonly problem: PluginDiagnosticInfo | undefined;
    /** 这台主机没这项能力的原因。 */
    readonly unavailableReason: DisplayText | undefined;
    readonly canReload: boolean;
    readonly canOpenLog: boolean;
  };
  /** 版本那一节；没装的没有。 */
  readonly versions: {
    readonly current: string;
    readonly origin: string;
    readonly previous: string | undefined;
    readonly canRollback: boolean;
    readonly skipped: string | undefined;
  } | null;
  /**
   * 软件自带的那一版（需求 0271，设置稿第 4.4.6 节「版本」）：host 只对核得过的种子报。`canRestore`：在用的不是它（或者是它但文件
   * 被改过）、此刻没在做操作，给「装回软件自带的 x」。软件没带它是 null。
   */
  readonly bundled: { readonly version: string; readonly canRestore: boolean } | null;
  /** 新版本（装着的有新版本）或最新版本（没装的）；都不是没有。 */
  readonly latest: {
    readonly isNew: boolean;
    readonly version: string;
    readonly publishedAt: string;
    /** 包多大，KB，至少 1。 */
    readonly sizeKb: number;
    readonly blockedBy: PluginDiagnosticInfo | undefined;
    readonly changes: readonly AppChange[];
    /** 新版本要的系统插件（装着的才单列，没装的写在「要求」里）。 */
    readonly requirements: readonly RequirementLine[];
  } | null;
  readonly requirements: {
    readonly hostApi: number;
    readonly pageApi: number;
    readonly lines: readonly RequirementLine[];
  };
  readonly trust: readonly TrustLine[];
  /** 能力按风险排：高、中、低。 */
  readonly capabilities: readonly CapabilityLine[];
  readonly contributes: readonly ContributeLine[];
  /** 谁在用它：别的插件 `requires` 里有它，或要它提供的服务、它开的口子。 */
  readonly usedBy: readonly DisplayText[];
  readonly info: {
    readonly kind: MarketPlugin['kind'];
    readonly author: string | undefined;
    readonly homepage: string | undefined;
    readonly license: string | undefined;
    readonly isSigned: boolean;
  };
  /** 最下面卸载那一块；不能卸载、也没展开的没有。 */
  readonly uninstall: UninstallView | null;
  /** 停用前展开着的那一块；没展开没有。 */
  readonly disable: DisableImpact | null;
}

/** 详情卡记着的卸载那一块：展开没有、勾没勾、操作 id、跟着的那次操作。 */
export interface DetailUninstallState {
  readonly isOpen: boolean;
  readonly shouldTrashData: boolean;
  readonly operationId: string | null;
  readonly tracking: StepTracking | null;
}

/** 算详情要的：插件列表和确认卡、哪个插件、卸载那一块、停用前那一块展没展开。 */
export interface DetailInput {
  readonly list: PluginList;
  readonly cards: readonly ConfirmCard[];
  readonly id: string;
  readonly uninstall: DetailUninstallState;
  readonly isDisableOpen: boolean;
}

const RISK_ORDER: readonly string[] = ['high', 'mid', 'low'];
const BYTES_PER_KB = 1024;

function trustOf(plugin: MarketPlugin): TrustLine[] {
  return [
    ...(plugin.hasPage ? (['page-code'] as const) : []),
    ...(plugin.hasHost ? (['host-code'] as const) : []),
    ...(plugin.kind === 'personal' ? (['not-official'] as const) : []),
  ];
}

function sortedCapabilities(lines: readonly CapabilityLine[]): CapabilityLine[] {
  return lines.toSorted((a, b) => RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk));
}

// 装着的版本够不够；版本号认不出的当不够，写出来让人看
function isAtLeast(version: string | undefined, wanted: string): boolean {
  if (version === undefined) {
    return false;
  }
  try {
    return compareVersions(version, wanted) >= 0;
  } catch {
    // 版本号认不出：不知道够不够，当不够
    return false;
  }
}

function pluginLinesOf(
  required: MarketPlugin['requires']['plugins'],
  list: PluginList,
): RequirementLine[] {
  const byId = new Map(list.plugins.map((each) => [each.id, each]));
  return Object.entries(required).map(([id, each]) => ({
    kind: 'plugin',
    name: id,
    wanted: each.minVersion,
    isOptional: each.optional,
    isMet: isAtLeast(byId.get(id)?.version, each.minVersion),
  }));
}

function requirementsOf(plugin: MarketPlugin, list: PluginList): RequirementLine[] {
  const provided = new Set(
    list.plugins.filter(isInstalled).flatMap((each) => each.contributes.services),
  );
  const services = Object.entries(plugin.requires.services).map(([name, required]) => ({
    kind: 'service' as const,
    name,
    wanted: required.version,
    isOptional: required.optional,
    // 内核服务（openatelier.shell/…）壳子一直提供，不归哪个插件
    isMet: provided.has(name) || KERNEL_CONTRACTS.has(name),
  }));
  return [...pluginLinesOf(plugin.requires.plugins, list), ...services];
}

function isUsing(other: MarketPlugin, plugin: MarketPlugin): boolean {
  const services = new Set(plugin.contributes.services);
  const points = new Set(plugin.contributes.extensionPoints);
  return (
    Object.hasOwn(other.requires.plugins, plugin.id) ||
    Object.keys(other.requires.services).some((name) => services.has(name)) ||
    Object.keys(other.requires.extensionPoints).some((name) => points.has(name))
  );
}

function usedByOf(plugin: MarketPlugin, list: PluginList): DisplayText[] {
  return list.plugins
    .filter((other) => other.id !== plugin.id && isInstalled(other))
    .filter((other) => isUsing(other, plugin))
    .map((other) => other.name);
}

/** 停用它有什么影响：有卡片种类、或者有别的插件用着它；都没有是 null（直接停用，不展开）。 */
export function disableImpactOf(plugin: MarketPlugin, list: PluginList): DisableImpact | null {
  const hasCards = plugin.contributes.cardTypes.length > 0;
  const usedBy = usedByOf(plugin, list);
  return hasCards || usedBy.length > 0 ? { hasCards, usedBy } : null;
}

function isReloadable(plugin: MarketPlugin): boolean {
  return (
    plugin.state === 'running' ||
    (plugin.state === 'disabled' && plugin.disabledReason === PLUGIN_DISABLED_REASONS.problem)
  );
}

// 同一个插件一次只做一件（设计第 14.3 节）：有操作在进行时什么都不能点
function isIdle(plugin: MarketPlugin): boolean {
  return plugin.operation === undefined;
}

// 能停用、能卸载的：装着的自定义插件，此刻没在做操作（系统插件不能停用、不能卸载）
function isManageable(plugin: MarketPlugin): boolean {
  return isIdle(plugin) && isInstalled(plugin) && plugin.kind !== 'system';
}

function headPrimaryOf(plugin: MarketPlugin, isOffline: boolean): HeadPrimary | null {
  const { latest } = plugin;
  if (!isIdle(plugin) || latest === null || !latest.isInstallable) {
    return null;
  }
  const isEnabled = !isOffline;
  if (!isInstalled(plugin)) {
    return { kind: 'install', version: latest.version, isEnabled };
  }
  if (plugin.hasUpdate) {
    return { kind: 'update', version: latest.version, isEnabled };
  }
  return repairOf(plugin) === 'reinstall'
    ? { kind: 'reinstall', version: latest.version, isEnabled }
    : null;
}

function toggleOf(plugin: MarketPlugin): PluginDetailView['head']['toggle'] {
  return isManageable(plugin) ? { isOn: plugin.isEnabled } : null;
}

function statusOf(plugin: MarketPlugin, card: PluginCardView): PluginDetailView['status'] {
  const { capability } = plugin;
  return {
    status: card.status,
    problem: plugin.problem,
    unavailableReason: capability?.available === false ? capability.reason : undefined,
    canReload: isIdle(plugin) && isInstalled(plugin) && isReloadable(plugin),
    canOpenLog: isInstalled(plugin),
  };
}

function versionsOf(plugin: MarketPlugin): PluginDetailView['versions'] {
  if (plugin.version === undefined) {
    return null;
  }
  return {
    current: plugin.version,
    origin: plugin.origin ?? 'market',
    previous: plugin.previousVersion,
    canRollback: isIdle(plugin) && plugin.previousVersion !== undefined,
    skipped: plugin.skippedVersion,
  };
}

function bundledOf(plugin: MarketPlugin): PluginDetailView['bundled'] {
  const version = plugin.bundledVersion;
  if (version === null) {
    return null;
  }
  // 跟 host 的「装回」一样：在用的就是这一版、文件也没坏时不用装回
  const isInUse = plugin.version === version && plugin.state !== 'damaged';
  return { version, canRestore: isIdle(plugin) && !isInUse };
}

function latestOf(plugin: MarketPlugin, list: PluginList): PluginDetailView['latest'] {
  const { latest } = plugin;
  const isThere = isInstalled(plugin);
  if (latest === null || (isThere && !plugin.hasUpdate)) {
    return null;
  }
  return {
    isNew: isThere,
    version: latest.version,
    publishedAt: latest.publishedAt,
    sizeKb: Math.max(1, Math.round(latest.size / BYTES_PER_KB)),
    blockedBy: latest.blockedBy,
    changes: latest.changes,
    requirements: isThere ? pluginLinesOf(latest.requires.plugins, list) : [],
  };
}

function contributesOf(plugin: MarketPlugin): ContributeLine[] {
  const { cardTypes, commands, services, extensionPoints, extensions } = plugin.contributes;
  const lines: ContributeLine[] = [
    { kind: 'cards', count: cardTypes.length },
    { kind: 'commands', count: commands },
    { kind: 'services', names: services },
    { kind: 'points', names: extensionPoints },
    { kind: 'extensions', names: Object.keys(extensions) },
  ];
  return lines.filter((line) => ('count' in line ? line.count > 0 : line.names.length > 0));
}

// 卸载那一块走到哪：展开以后先等 host 给确认卡，点了确认等它卸完；卸完、没做成看这次操作的结果
function uninstallStepOf(input: DetailInput): {
  readonly step: UninstallStep;
  readonly problem?: PluginDiagnosticInfo;
} {
  const { uninstall, list, cards } = input;
  if (!uninstall.isOpen) {
    return { step: 'idle' };
  }
  const { tracking } = uninstall;
  const phase = tracking === null ? null : stepCardOf(tracking, { list, cards }).phase;
  if (phase?.step === 'done') {
    return { step: 'done' };
  }
  if (phase?.step === 'failed') {
    return { step: 'failed', problem: phase.problem };
  }
  const card = cards.find((each) => each.operationId === uninstall.operationId);
  if (card === undefined) {
    return { step: 'preparing' };
  }
  return { step: tracking?.confirmed === null ? 'ready' : 'confirming' };
}

const SYSTEM_UNINSTALL: UninstallView = {
  step: 'system',
  isPersonal: false,
  version: '',
  breaks: [],
  shouldTrashData: false,
  canConfirm: false,
  problem: undefined,
};

function uninstallOf(plugin: MarketPlugin, input: DetailInput): UninstallView | null {
  const { uninstall, cards } = input;
  if (!uninstall.isOpen && !isManageable(plugin)) {
    return plugin.kind === 'system' ? SYSTEM_UNINSTALL : null;
  }
  const { step, problem } = uninstallStepOf(input);
  const card = cards.find((each) => each.operationId === uninstall.operationId);
  return {
    step,
    isPersonal: plugin.kind === 'personal',
    version: plugin.version ?? plugin.uninstalled?.lastVersion ?? '',
    breaks: card?.breaks.map((each) => each.name) ?? [],
    shouldTrashData: uninstall.shouldTrashData,
    canConfirm: step === 'ready',
    problem,
  };
}

/** 这个插件的详情；不在列表里了回 null。 */
export function pluginDetailOf(input: DetailInput): PluginDetailView | null {
  const { list, id } = input;
  const plugin = list.plugins.find((each) => each.id === id);
  if (plugin === undefined) {
    return null;
  }
  const context = cardContextOf(list);
  const card = installedCardOf(plugin, context);
  const capabilities = isInstalled(plugin)
    ? plugin.capabilities
    : (plugin.latest?.capabilities ?? []);
  return {
    id,
    card,
    head: { primary: headPrimaryOf(plugin, context.isOffline), toggle: toggleOf(plugin) },
    notices: noticesOf(list)
      .filter((notice) => notice.pluginId === id)
      .map((notice) => ({
        ...notice,
        actions: notice.actions.filter((action) => action !== 'details'),
      })),
    status: statusOf(plugin, card),
    versions: versionsOf(plugin),
    bundled: bundledOf(plugin),
    latest: latestOf(plugin, list),
    requirements: {
      hostApi: list.app.pluginApi.host.level,
      pageApi: list.app.pluginApi.page.level,
      lines: requirementsOf(plugin, list),
    },
    trust: trustOf(plugin),
    capabilities: sortedCapabilities(capabilities),
    contributes: contributesOf(plugin),
    usedBy: usedByOf(plugin, list),
    info: {
      kind: plugin.kind,
      author: plugin.author,
      homepage: plugin.homepage,
      license: plugin.license,
      isSigned: plugin.kind !== 'personal',
    },
    uninstall: uninstallOf(plugin, input),
    disable: input.isDisableOpen ? disableImpactOf(plugin, list) : null,
  };
}
