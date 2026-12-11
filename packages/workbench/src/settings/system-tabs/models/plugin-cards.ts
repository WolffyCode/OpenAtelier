import type { DisplayText, MarketPlugin, PluginOperation } from '@openatelier/protocol';

/*
 * 「界面插件」页签上一张插件卡要的东西（需求 0257，设置定稿第 4.4.4 节「一张卡只留六样」）：已安装、插件市场两页用同一种卡。
 * 都是纯函数，按 host 推来的插件列表算；设置换皮时视图直接用，不再算一遍。
 */

/**
 * 卡底右边那一格只放一样（定稿第 4.4.4 节「主操作那一格」），按这个顺序取第一个成立的：
 * - `progress`：正在做的操作（下载进度、核对中、等确认、排队、换上、重新加载）；
 * - `update`：有新版本，蓝色「更新」；`needs-app`：新版本要先更新软件（黄）；
 * - `retry`：起不来、自动停用了，「再试一次」（重新加载）；
 * - `details`：不兼容、等待、文件被改过，进详情看怎么办；
 * - `rollback`：在用的这一版撤回了，「回到 x」；`logs`：系统插件在用兜底的那份，「看日志」；
 * - 没事时：自定义插件 `toggle`（开关），系统插件 `locked`（一直开着）；
 * - 市场里没装的：`install`（能装）、`needs-app`；装了的 `installed`；以前装过的个人插件 `import`。
 */
export type PluginCardAction =
  | { readonly kind: 'progress'; readonly operation: PluginOperation }
  | { readonly kind: 'update'; readonly version: string }
  | { readonly kind: 'needs-app'; readonly minApp: string }
  | { readonly kind: 'retry' }
  | { readonly kind: 'details' }
  | { readonly kind: 'rollback'; readonly version: string }
  | { readonly kind: 'logs' }
  | { readonly kind: 'toggle'; readonly isOn: boolean }
  | { readonly kind: 'locked' }
  | { readonly kind: 'install'; readonly version: string }
  | { readonly kind: 'installed' }
  | { readonly kind: 'import' };

/**
 * 版本后面写的状态（定稿第 4.4.4 节：正常运行不写；停用、有问题、在换的时候才写）。`registered` 已登记还没用到、`starting`
 * 正在启动、`trial` 试用中（换上以后还没撑过 90 秒）、`withdrawn` 已撤回、`fallback` 在用上一个、`unavailable` 这台主机没
 * 这项能力，别的照插件列表的 `state`（`disabled` 分你停的和起不来停的）。
 */
export type PluginCardStatus =
  | 'registered'
  | 'starting'
  | 'trial'
  | 'updating'
  | 'disabled'
  | 'disabled-by-problem'
  | 'incompatible'
  | 'waiting'
  | 'damaged'
  | 'shadowed'
  | 'withdrawn'
  | 'fallback'
  | 'unavailable'
  | 'not-installed'
  | 'formerly-installed';

/** 一张插件卡：图标、名字、来源、一句话、版本和状态、一个主操作。 */
export interface PluginCardView {
  readonly id: string;
  readonly name: DisplayText;
  readonly icon: string | undefined;
  readonly description: DisplayText | undefined;
  readonly kind: MarketPlugin['kind'];
  /** 个人插件自报的作者；系统、官方插件写 OpenAtelier，不用这一项。 */
  readonly author: string | undefined;
  /** 装着的这一版从哪来；没装是 undefined。 */
  readonly origin: MarketPlugin['origin'];
  /** 在用的版本；没装的是 undefined（市场里写最新的那一版）。 */
  readonly version: string | undefined;
  /** 有新版本时「在用 → 新」的新那一个；市场里没装的是最新的那一版。 */
  readonly nextVersion: string | undefined;
  readonly status: PluginCardStatus | null;
  readonly action: PluginCardAction;
  /** 卡的框：有新版本淡蓝、有问题淡红、停用的淡下去、没装的系统插件虚线。 */
  readonly tone: 'normal' | 'update' | 'problem' | 'dimmed' | 'placeholder';
}

/** 装着没有：卸载过的、只在总清单里的都没有 `version`。 */
export function isInstalled(plugin: MarketPlugin): boolean {
  return plugin.version !== undefined;
}

/** 有问题：起不来停用了、不兼容、等待、文件被改过、系统插件在用兜底的那份。 */
export function hasProblem(plugin: MarketPlugin): boolean {
  const isStoppedByProblem = plugin.state === 'disabled' && plugin.disabledReason === 'problem';
  const isBroken = PROBLEM_STATES.has(plugin.state);
  return isInstalled(plugin) && (isStoppedByProblem || isBroken || plugin.fallback !== undefined);
}

const PROBLEM_STATES: ReadonlySet<string> = new Set(['incompatible', 'waiting', 'damaged']);

function updateActionOf(plugin: MarketPlugin): PluginCardAction | undefined {
  const { latest } = plugin;
  if (!plugin.hasUpdate || latest === null) {
    return undefined;
  }
  return latest.isInstallable
    ? { kind: 'update', version: latest.version }
    : { kind: 'needs-app', minApp: latest.minApp };
}

// 有事要处理时那一格先给那件事；按定稿的顺序，先成立的先给
function pendingActionOf(plugin: MarketPlugin): PluginCardAction | undefined {
  if (plugin.operation !== undefined) {
    return { kind: 'progress', operation: plugin.operation };
  }
  const update = updateActionOf(plugin);
  if (update !== undefined) {
    return update;
  }
  if (plugin.state === 'disabled' && plugin.disabledReason === 'problem') {
    return { kind: 'retry' };
  }
  // 不兼容、等待、文件被改过：怎么办写在详情里
  if (PROBLEM_STATES.has(plugin.state)) {
    return { kind: 'details' };
  }
  if (plugin.withdrawn !== undefined && plugin.previousVersion !== undefined) {
    return { kind: 'rollback', version: plugin.previousVersion };
  }
  return plugin.fallback === undefined ? undefined : { kind: 'logs' };
}

function idleActionOf(plugin: MarketPlugin): PluginCardAction {
  return plugin.kind === 'system' ? { kind: 'locked' } : { kind: 'toggle', isOn: plugin.isEnabled };
}

// 没装的：以前装过的个人插件只能从本地导入；总清单里的能装就「安装」，要先更新软件写明
function notInstalledActionOf(plugin: MarketPlugin): PluginCardAction {
  const { latest } = plugin;
  if (latest === null) {
    return { kind: 'import' };
  }
  if (plugin.operation !== undefined) {
    return { kind: 'progress', operation: plugin.operation };
  }
  return latest.isInstallable
    ? { kind: 'install', version: latest.version }
    : { kind: 'needs-app', minApp: latest.minApp };
}

const STATE_STATUSES: Readonly<Record<string, PluginCardStatus>> = {
  updating: 'updating',
  incompatible: 'incompatible',
  waiting: 'waiting',
  damaged: 'damaged',
  shadowed: 'shadowed',
};

function disabledStatusOf(plugin: MarketPlugin): PluginCardStatus {
  return plugin.disabledReason === 'problem' ? 'disabled-by-problem' : 'disabled';
}

// 状态是 host 报来的字符串：只认表里自己写的，`constructor` 这类原型上的名字不算
function stateStatusOf(state: string): PluginCardStatus | undefined {
  return Object.hasOwn(STATE_STATUSES, state) ? STATE_STATUSES[state] : undefined;
}

// 装着的：先看列表的状态，再看撤回、兜底、能力、试用、还没跑
function installedStatusOf(plugin: MarketPlugin): PluginCardStatus | null {
  if (plugin.state === 'disabled') {
    return disabledStatusOf(plugin);
  }
  const fromState = stateStatusOf(plugin.state);
  if (fromState !== undefined) {
    return fromState;
  }
  if (plugin.withdrawn !== undefined) {
    return 'withdrawn';
  }
  if (plugin.fallback !== undefined) {
    return 'fallback';
  }
  if (plugin.capability?.available === false) {
    return 'unavailable';
  }
  return activityStatusOf(plugin);
}

function activityStatusOf(plugin: MarketPlugin): PluginCardStatus | null {
  if (plugin.isTrial) {
    return 'trial';
  }
  if (plugin.activation === 'registered') {
    return 'registered';
  }
  return plugin.activation === 'starting' ? 'starting' : null;
}

function toneOf(plugin: MarketPlugin, action: PluginCardAction): PluginCardView['tone'] {
  if (!isInstalled(plugin)) {
    return plugin.kind === 'system' ? 'placeholder' : 'normal';
  }
  if (hasProblem(plugin)) {
    return 'problem';
  }
  if (action.kind === 'update' || action.kind === 'needs-app') {
    return 'update';
  }
  return plugin.isEnabled ? 'normal' : 'dimmed';
}

function notInstalledStatusOf(plugin: MarketPlugin): PluginCardStatus {
  return plugin.uninstalled === undefined ? 'not-installed' : 'formerly-installed';
}

/**
 * 「已安装」里的一张卡（没装的系统插件也在这一页，灰着带「安装」）。
 */
export function installedCardOf(plugin: MarketPlugin): PluginCardView {
  const isThere = isInstalled(plugin);
  const action = isThere
    ? (pendingActionOf(plugin) ?? idleActionOf(plugin))
    : notInstalledActionOf(plugin);
  const status = isThere ? installedStatusOf(plugin) : notInstalledStatusOf(plugin);
  return cardOf(plugin, { action, status });
}

/**
 * 「插件市场」里的一张卡：没装的「安装」，装了的有新版本「更新」、没有「✓ 已安装」，以前装过的个人插件「从本地导入…」。
 */
export function marketCardOf(plugin: MarketPlugin): PluginCardView {
  if (!isInstalled(plugin)) {
    return cardOf(plugin, {
      action: notInstalledActionOf(plugin),
      status: plugin.uninstalled === undefined ? null : 'formerly-installed',
    });
  }
  const pending = plugin.operation === undefined ? updateActionOf(plugin) : pendingActionOf(plugin);
  return cardOf(plugin, { action: pending ?? { kind: 'installed' }, status: null });
}

function cardOf(
  plugin: MarketPlugin,
  shown: { readonly action: PluginCardAction; readonly status: PluginCardStatus | null },
): PluginCardView {
  const { action, status } = shown;
  const nextVersion = plugin.hasUpdate || !isInstalled(plugin) ? plugin.latest?.version : undefined;
  return {
    id: plugin.id,
    name: plugin.name,
    icon: plugin.icon,
    description: plugin.description,
    kind: plugin.kind,
    author: plugin.author,
    origin: plugin.origin,
    version: plugin.version ?? plugin.uninstalled?.lastVersion,
    nextVersion,
    status,
    action,
    tone: toneOf(plugin, action),
  };
}
