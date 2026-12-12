import type { MarketPlugin, PluginList, UiRole } from '@openatelier/protocol';
import type { SafeModeReason } from './safe-mode-store.ts';

// 安全模式页的纯规则（需求 0267）：插件分哪一段、写什么状态、能点哪几个按钮、诊断信息怎么写

/** 插件表的四段（设置界面重新设计第 4.10 节）。 */
const PLUGIN_SECTIONS = ['ui-system', 'core-system', 'official', 'personal'] as const;
export type PluginSection = (typeof PLUGIN_SECTIONS)[number];

/** 一行写的状态。 */
export type SafeModePluginStatus = 'running' | 'disabled' | 'failed' | 'safe-mode';

// 插件列表里算「起不来」的状态：文件坏了、对不上、等服务
const FAILED_STATES: ReadonlySet<string> = new Set(['incompatible', 'waiting', 'damaged']);

/** 装着的才进表：没装的（总清单里有、卸载过的）是 `undefined`。 */
function isInstalled(plugin: MarketPlugin): boolean {
  return plugin.version !== undefined;
}

/**
 * 装着的插件归哪一段；没装的不进表。界面框架那段是本机 host 版本组里担着角色（画布、侧边栏、设置）的系统插件，别的系统插件
 * 归协议和引擎。
 */
export function sectionOf(
  plugin: MarketPlugin,
  rolePluginIds: ReadonlySet<string>,
): PluginSection | undefined {
  if (!isInstalled(plugin)) {
    return undefined;
  }
  if (plugin.kind === 'system') {
    return rolePluginIds.has(plugin.id) ? 'ui-system' : 'core-system';
  }
  return plugin.kind === 'official' ? 'official' : 'personal';
}

/** 一行写的状态：停用、起不来、安全模式下没启动，别的都算运行中。 */
export function statusOf(plugin: MarketPlugin): SafeModePluginStatus {
  if (plugin.state === 'safe-mode') {
    return 'safe-mode';
  }
  if (plugin.state === 'disabled') {
    return plugin.disabledReason === 'problem' ? 'failed' : 'disabled';
  }
  return FAILED_STATES.has(plugin.state) ? 'failed' : 'running';
}

/** 能停用、启用：只给自定义插件（官方、个人），系统插件不能停。 */
export function canToggle(plugin: MarketPlugin): boolean {
  return isInstalled(plugin) && plugin.kind !== 'system';
}

/** 能从安装包重新装哪一版：软件自带它时（需求 0268）是那一版，断网也装得回；不带是 `undefined`。 */
export function bundledVersionOf(plugin: MarketPlugin): string | undefined {
  return isInstalled(plugin) ? (plugin.bundledVersion ?? undefined) : undefined;
}

/** 能回到哪一版：有上一个时回它（系统插件也能点）；没有是 `undefined`。 */
export function rollbackVersionOf(plugin: MarketPlugin): string | undefined {
  return isInstalled(plugin) ? plugin.previousVersion : undefined;
}

/** 按段分好的插件表；每段按 id 排。 */
export function pluginTableOf(
  list: PluginList,
  rolePluginIds: ReadonlySet<string>,
): ReadonlyMap<PluginSection, MarketPlugin[]> {
  const table = new Map<PluginSection, MarketPlugin[]>(
    PLUGIN_SECTIONS.map((section) => [section, []]),
  );
  for (const plugin of list.plugins) {
    const section = sectionOf(plugin, rolePluginIds);
    if (section !== undefined) {
      table.get(section)?.push(plugin);
    }
  }
  for (const plugins of table.values()) {
    plugins.sort((left, right) => left.id.localeCompare(right.id));
  }
  return table;
}

/**
 * 缺的角色各该怎么办（需求 0279）：`installable` 总清单里有、没装、担这个角色的系统插件，「装上缺的系统插件」装它们；
 * `unlisted` 总清单里没有担这个角色的；`isIndexMissing` 还没拿到过总清单，该装哪个不知道，写「连上网才能装」。
 * 担这个角色的系统插件已经装着（起不来、文件坏了）不算在两边里：插件表那一行有回到上一个版本、从安装包重新装。
 */
export interface MissingPlan {
  readonly installable: readonly MarketPlugin[];
  readonly unlisted: readonly UiRole[];
  readonly isIndexMissing: boolean;
}

/** 按总清单条目和装着的产物清单写的角色找（只认系统插件，一审 S1）。 */
export function missingPlanOf(list: PluginList, missingRoles: readonly UiRole[]): MissingPlan {
  if (list.index.fetchedAt === null) {
    return { installable: [], unlisted: [], isIndexMissing: true };
  }
  const installable: MarketPlugin[] = [];
  const unlisted: UiRole[] = [];
  for (const role of missingRoles) {
    const holders = list.plugins.filter(
      (plugin) => plugin.kind === 'system' && plugin.role === role,
    );
    if (holders.some(isInstalled)) {
      continue;
    }
    const listed = holders.find((plugin) => plugin.latest !== null);
    if (listed === undefined) {
      unlisted.push(role);
    } else {
      installable.push(listed);
    }
  }
  return { installable, unlisted, isIndexMissing: false };
}

/** 「拷贝诊断信息」拷的：软件版本、插件接口级别、为什么在这、每个装着的插件的版本和状态（不写名字，id 就够认）。 */
export function diagnosticsOf(input: {
  readonly reason: SafeModeReason;
  readonly list: PluginList | undefined;
}): string {
  const { reason, list } = input;
  if (list === undefined) {
    return `safe-mode: ${reason}\nhost: not connected`;
  }
  const { app } = list;
  const header = [
    `safe-mode: ${reason}`,
    `app: ${app.version}`,
    `plugin-api: host ${JSON.stringify(app.pluginApi.host)}, page ${JSON.stringify(app.pluginApi.page)}`,
    `index: ${list.index.fetchedAt ?? 'never fetched'}`,
  ];
  const rows = list.plugins
    .filter((plugin) => isInstalled(plugin))
    .map((plugin) => {
      const problem = plugin.problem === undefined ? '' : ` (${plugin.problem.code})`;
      return `${plugin.id} ${plugin.version ?? ''} ${plugin.kind} ${plugin.state}${problem}`;
    });
  return [...header, ...rows].join('\n');
}
