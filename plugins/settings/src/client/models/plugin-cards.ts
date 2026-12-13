import {
  MARKET_CATEGORIES,
  PLUGIN_DISABLED_REASONS,
  type DisplayText,
  type MarketPlugin,
  type PluginList,
  type PluginOperation,
} from '@openatelier/sdk';

/*
 * 「界面插件」页签上一张插件卡要的东西（需求 0257，设置定稿第 4.4.4 节「一张卡只留六样」）：已安装、插件市场两页用同一种卡。
 * 都是纯函数，按 host 推来的插件列表算；设置换皮时视图直接用，不再算一遍。
 */

/**
 * 卡底右边那一格只放一样（定稿第 4.4.4 节「主操作那一格」），按这个顺序取第一个成立的：
 * - `progress`：正在做的操作（下载进度、核对中、等确认、排队、换上、重新加载）；
 * - `update`：有新版本，蓝色「更新」；`needs-app`：新版本要先更新软件（黄）；
 * - `retry`：起不来、自动停用了，「再试一次」（重新加载）；
 * - `reinstall`、`import`：文件被改过，总清单里正好是这一版的「重新装一次」，本地来的「从本地导入…」再导入一次（需求 0260）；
 * - `details`：不兼容、等待、修不了的文件被改过，进详情看怎么办；
 * - `rollback`：在用的这一版撤回了，「回到 x」；`logs`：系统插件在用兜底的那份，「看日志」；
 * - 没事时：自定义插件 `toggle`（开关），系统插件 `locked`（一直开着）；
 * - 市场里没装的：`install`（能装）、`needs-app`；装了的 `installed`；以前装过的个人插件 `import`。
 */
export type PluginCardAction =
  | { readonly kind: 'progress'; readonly operation: PluginOperation }
  | { readonly kind: 'update'; readonly version: string }
  | { readonly kind: 'needs-app'; readonly minApp: string }
  | { readonly kind: 'retry' }
  | { readonly kind: 'reinstall' }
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
 * 正在启动、`trial` 试用中（换上以后还没撑过 90 秒）、`withdrawn` 已撤回、`fallback` 起不来在用上一个（`fallback-bundled` 在用软件
 * 自带的、`fallback-none` 没有能换的，需求 0271）、`unavailable` 这台主机没
 * 这项能力，别的照插件列表的 `state`（`disabled` 分你停的和起不来停的；`safe-mode` 以安全模式启动、这次没起，需求 0267）。
 */
type PluginCardStatus =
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
  | 'safe-mode'
  | 'withdrawn'
  | 'fallback'
  | 'fallback-bundled'
  | 'fallback-none'
  | 'unavailable'
  | 'not-installed'
  | 'formerly-installed';

/** 卡上「谁做的」：OpenAtelier 出的，或者个人插件自报的作者。 */
type CardSource =
  | { readonly by: 'openatelier' }
  | { readonly by: 'author'; readonly author: string }
  | { readonly by: 'unknown-author' };

function sourceOf(plugin: MarketPlugin): CardSource {
  if (plugin.kind !== 'personal') {
    return { by: 'openatelier' };
  }
  return plugin.author === undefined
    ? { by: 'unknown-author' }
    : { by: 'author', author: plugin.author };
}

/**
 * 主操作那一格怎么画：`switch` 开关；`button` 能点的按钮（`isPrimary` 蓝色）；`label` 只写出来、点不了（在做的、已装、一直开着、
 * 要先更新软件）。
 */
type ActionMode = 'switch' | 'button' | 'label';

/** 一张插件卡：图标、名字、来源、一句话、版本和状态、一个主操作。 */
export interface PluginCardView {
  readonly id: string;
  readonly name: DisplayText;
  readonly icon: string | undefined;
  readonly description: DisplayText | undefined;
  readonly kind: MarketPlugin['kind'];
  /** 来源那一行：系统、官方插件「OpenAtelier · 种类」，个人插件「作者 · 个人插件」（没写作者只写「个人插件」）。 */
  readonly source: CardSource;
  /** 系统插件在哪一层（来源那一行后面写）：担着界面角色的是界面框架，别的是协议和引擎；自定义插件没有（需求 0271）。 */
  readonly layer: 'ui' | 'core' | undefined;
  /**
   * 图标底板按什么上色（颜色令牌 `plate-<它>`，需求 0271，设置稿第 4.4.4 节）：系统插件 `system`，别的是第一个市场分类，
   * 没写、认不出的当工具。
   */
  readonly plate: string;
  /** 版本那一格先写的：在用的；没装的写最新那一版，以前装过的写最后装的那一版。 */
  readonly version: string | undefined;
  /** 有新版本时「在用 → 新」的新那一个；别的时候没有箭头。 */
  readonly nextVersion: string | undefined;
  readonly status: PluginCardStatus | null;
  /** 状态写红字（有问题的卡）。 */
  readonly isStatusBad: boolean;
  readonly action: PluginCardAction;
  readonly actionMode: ActionMode;
  /** 开关此刻开着没有（`actionMode` 是 `switch` 时用）。 */
  readonly isSwitchOn: boolean;
  readonly isActionPrimary: boolean;
  /** 连不上时「安装」「更新」灰着（定稿第 4.4.5 节）；别的照常能点。 */
  readonly isActionEnabled: boolean;
  /** 「一直开着」悬停时说为什么。 */
  readonly hasLockedHint: boolean;
  /** 以前装过的个人插件卡上多一个「不再显示」（只在插件市场里）。 */
  readonly canDismiss: boolean;
  /**
   * 没装、软件自带它的：「安装」旁边多一个「▾」，里面「装回软件自带的 x」，不用下载、断网也能点（需求 0271，设置稿第 4.4.5
   * 节）。别的时候没有。
   */
  readonly bundledOffer: string | undefined;
  /** 卡的框：有新版本淡蓝、有问题淡红、停用的淡下去、没装的系统插件虚线。 */
  readonly tone: 'normal' | 'update' | 'problem' | 'dimmed' | 'placeholder';
}

/** 算卡要的此刻的情况：连没连上总清单。 */
export interface CardContext {
  /** 上一次拉总清单是连不上（装、更新要下载，灰着）。 */
  readonly isOffline: boolean;
}

/** 此刻能不能下载：上一次拉总清单连不上就当不能（`index.error.kind` 是 `network`）。 */
export function cardContextOf(list: PluginList): CardContext {
  return { isOffline: list.index.error?.kind === 'network' };
}

/** 装着没有：卸载过的、只在总清单里的都没有 `version`。 */
export function isInstalled(plugin: MarketPlugin): boolean {
  return plugin.version !== undefined;
}

/** 有问题：起不来停用了、不兼容、等待、文件被改过、系统插件在用兜底的那份。 */
export function hasProblem(plugin: MarketPlugin): boolean {
  const isStoppedByProblem =
    plugin.state === 'disabled' && plugin.disabledReason === PLUGIN_DISABLED_REASONS.problem;
  const isBroken = PROBLEM_STATES.has(plugin.state);
  return isInstalled(plugin) && (isStoppedByProblem || isBroken || plugin.fallback !== undefined);
}

const PROBLEM_STATES: ReadonlySet<string> = new Set(['incompatible', 'waiting', 'damaged']);

/**
 * 文件被改过的插件怎么修（需求 0260）：本地来的再导入一次它的包（`import`）；总清单里正好是这一版、能装的重新装一次
 * （`reinstall`）；别的（总清单里是新版本的走「更新」、总清单里没有的）是 null。卡、详情头、提示都按它给出路。
 */
export function repairOf(plugin: MarketPlugin): 'reinstall' | 'import' | null {
  if (plugin.state !== 'damaged') {
    return null;
  }
  if (plugin.origin === 'local') {
    return 'import';
  }
  const { latest } = plugin;
  const isThisVersionListed =
    latest !== null && latest.version === plugin.version && latest.isInstallable;
  return isThisVersionListed ? 'reinstall' : null;
}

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
  if (plugin.state === 'disabled' && plugin.disabledReason === PLUGIN_DISABLED_REASONS.problem) {
    return { kind: 'retry' };
  }
  const problemAction = problemActionOf(plugin);
  if (problemAction !== undefined) {
    return problemAction;
  }
  if (plugin.withdrawn !== undefined && plugin.previousVersion !== undefined) {
    return { kind: 'rollback', version: plugin.previousVersion };
  }
  return plugin.fallback === undefined ? undefined : { kind: 'logs' };
}

// 不兼容、等待、文件被改过：修得了的给修的那一样，别的怎么办写在详情里
function problemActionOf(plugin: MarketPlugin): PluginCardAction | undefined {
  const repair = repairOf(plugin);
  if (repair !== null) {
    return { kind: repair };
  }
  return PROBLEM_STATES.has(plugin.state) ? { kind: 'details' } : undefined;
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
  'safe-mode': 'safe-mode',
};

function disabledStatusOf(plugin: MarketPlugin): PluginCardStatus {
  return plugin.disabledReason === PLUGIN_DISABLED_REASONS.problem
    ? 'disabled-by-problem'
    : 'disabled';
}

// 状态是 host 报来的字符串：只认表里自己写的，`constructor` 这类原型上的名字不算
function stateStatusOf(state: string): PluginCardStatus | undefined {
  return Object.hasOwn(STATE_STATUSES, state) ? STATE_STATUSES[state] : undefined;
}

// 装着的：先看列表的状态，再看撤回、兜底、能力、试用、还没跑；正常在跑是 null。「主机 › 概览」的后台也照它写（0288 一审 S2）
export function installedStatusOf(plugin: MarketPlugin): PluginCardStatus | null {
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
    return fallbackStatusOf(plugin.fallback.now);
  }
  if (plugin.capability?.available === false) {
    return 'unavailable';
  }
  return activityStatusOf(plugin);
}

// 换回了哪一份（插件列表的 `fallback.now`，线上收字符串）；认不出的照「上一个」写
const FALLBACK_STATUSES: Readonly<Record<string, PluginCardStatus>> = {
  previous: 'fallback',
  bundled: 'fallback-bundled',
  none: 'fallback-none',
};

function fallbackStatusOf(now: string): PluginCardStatus {
  return (Object.hasOwn(FALLBACK_STATUSES, now) ? FALLBACK_STATUSES[now] : undefined) ?? 'fallback';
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
export function installedCardOf(plugin: MarketPlugin, context: CardContext): PluginCardView {
  const isThere = isInstalled(plugin);
  const action = isThere
    ? (pendingActionOf(plugin) ?? idleActionOf(plugin))
    : notInstalledActionOf(plugin);
  const status = isThere ? installedStatusOf(plugin) : notInstalledStatusOf(plugin);
  return cardOf(plugin, { action, status, context, canDismiss: false });
}

/**
 * 「插件市场」里的一张卡：没装的「安装」，装了的有新版本「更新」、没有「✓ 已安装」，以前装过的个人插件「从本地导入…」
 * 「不再显示」。
 */
export function marketCardOf(plugin: MarketPlugin, context: CardContext): PluginCardView {
  if (!isInstalled(plugin)) {
    const action = notInstalledActionOf(plugin);
    const status = plugin.uninstalled === undefined ? null : 'formerly-installed';
    return cardOf(plugin, { action, status, context, canDismiss: action.kind === 'import' });
  }
  const pending = plugin.operation === undefined ? updateActionOf(plugin) : pendingActionOf(plugin);
  const action = pending ?? { kind: 'installed' };
  return cardOf(plugin, { action, status: null, context, canDismiss: false });
}

// 只写出来、点不了的：在做的操作、已装、一直开着、要先更新软件
const LABEL_ACTIONS: ReadonlySet<PluginCardAction['kind']> = new Set([
  'progress',
  'installed',
  'locked',
  'needs-app',
]);
const PRIMARY_ACTIONS: ReadonlySet<PluginCardAction['kind']> = new Set([
  'update',
  'install',
  'reinstall',
]);
// 要下载的：连不上时灰着
const DOWNLOADING_ACTIONS: ReadonlySet<PluginCardAction['kind']> = new Set([
  'update',
  'install',
  'reinstall',
]);

function actionModeOf(action: PluginCardAction): ActionMode {
  if (action.kind === 'toggle') {
    return 'switch';
  }
  return LABEL_ACTIONS.has(action.kind) ? 'label' : 'button';
}

// 版本那一格：装着的写在用的、有新版本再加箭头；没装的写最后装过的那一版，从没装过的写最新那一版
function versionsOf(plugin: MarketPlugin): Pick<PluginCardView, 'version' | 'nextVersion'> {
  if (isInstalled(plugin)) {
    return {
      version: plugin.version,
      nextVersion: plugin.hasUpdate ? plugin.latest?.version : undefined,
    };
  }
  return {
    version: plugin.uninstalled?.lastVersion ?? plugin.latest?.version,
    nextVersion: undefined,
  };
}

const SYSTEM_PLATE = 'system';
const FALLBACK_PLATE = 'tools';
const KNOWN_PLATES: ReadonlySet<string> = new Set(MARKET_CATEGORIES);

function plateOf(plugin: MarketPlugin): string {
  if (plugin.kind === 'system') {
    return SYSTEM_PLATE;
  }
  const [first] = plugin.categories;
  return first !== undefined && KNOWN_PLATES.has(first) ? first : FALLBACK_PLATE;
}

function layerOf(plugin: MarketPlugin): PluginCardView['layer'] {
  if (plugin.kind !== 'system') {
    return undefined;
  }
  return plugin.role === undefined ? 'core' : 'ui';
}

// 没装、要装的那一格（能装，或者要先更新软件）才给「装回软件自带的」；host 只对核得过的种子报 bundledVersion
const INSTALL_ACTIONS: ReadonlySet<PluginCardAction['kind']> = new Set(['install', 'needs-app']);

function bundledOfferOf(plugin: MarketPlugin, action: PluginCardAction): string | undefined {
  const canOffer = !isInstalled(plugin) && INSTALL_ACTIONS.has(action.kind);
  return canOffer ? (plugin.bundledVersion ?? undefined) : undefined;
}

function cardOf(
  plugin: MarketPlugin,
  shown: {
    readonly action: PluginCardAction;
    readonly status: PluginCardStatus | null;
    readonly context: CardContext;
    readonly canDismiss: boolean;
  },
): PluginCardView {
  const { action, status, context } = shown;
  const tone = toneOf(plugin, action);
  const isDownload = DOWNLOADING_ACTIONS.has(action.kind);
  return {
    id: plugin.id,
    name: plugin.name,
    icon: plugin.icon,
    description: plugin.description,
    kind: plugin.kind,
    source: sourceOf(plugin),
    layer: layerOf(plugin),
    plate: plateOf(plugin),
    ...versionsOf(plugin),
    status,
    isStatusBad: tone === 'problem',
    action,
    actionMode: actionModeOf(action),
    isSwitchOn: action.kind === 'toggle' && action.isOn,
    isActionPrimary: PRIMARY_ACTIONS.has(action.kind),
    isActionEnabled: !(isDownload && context.isOffline),
    hasLockedHint: action.kind === 'locked',
    canDismiss: shown.canDismiss,
    bundledOffer: bundledOfferOf(plugin, action),
    tone,
  };
}

/** 有新版本、能装的插件 id（「全部更新」带它们）；要先更新软件的不在里面。 */
export function updatableIdsOf(list: PluginList): string[] {
  return list.plugins
    .filter((plugin) => plugin.hasUpdate && plugin.latest?.isInstallable === true)
    .map(({ id }) => id);
}
