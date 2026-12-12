import type { MarketPlugin, PluginList } from '@openatelier/protocol';
import type { SafeModeReason } from './safe-mode-store.ts';

// 安全模式页的纯规则（需求 0267）：插件分哪一段、写什么状态、能点哪几个按钮、缺哪些系统插件、诊断信息怎么写

/** 插件表的四段（设置界面重新设计第 4.10 节）。 */
export const PLUGIN_SECTIONS = ['ui-system', 'core-system', 'official', 'personal'] as const;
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
 * 装着的插件归哪一段；没装的不进表。界面框架那段是有页面部分的系统插件：总清单条目的 `role` 随 0268 才有，现在按「有没有
 * 页面部分」分，跟划分记录里「界面框架层都是页面侧插件」一致。
 */
export function sectionOf(plugin: MarketPlugin): PluginSection | undefined {
  if (!isInstalled(plugin)) {
    return undefined;
  }
  if (plugin.kind === 'system') {
    return plugin.hasPage ? 'ui-system' : 'core-system';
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

/** 能回到哪一版：有上一个时回它（系统插件也能点）；没有是 `undefined`。 */
export function rollbackVersionOf(plugin: MarketPlugin): string | undefined {
  return isInstalled(plugin) ? plugin.previousVersion : undefined;
}

/**
 * 缺的系统插件：总清单里有、本机没装的系统插件。总清单条目有了 `role` 以后（0268）改按版本组的 `requiredRoles` 算。
 */
export function missingSystemPluginsOf(list: PluginList): MarketPlugin[] {
  return list.plugins.filter(
    (plugin) => plugin.kind === 'system' && !isInstalled(plugin) && plugin.latest !== null,
  );
}

/** 拿到过总清单没有：没拿到时缺的也装不了，写「连上网才能装」。 */
export function hasIndex(list: PluginList): boolean {
  return list.index.fetchedAt !== null;
}

/** 按段分好的插件表；每段按 id 排。 */
export function pluginTableOf(list: PluginList): ReadonlyMap<PluginSection, MarketPlugin[]> {
  const table = new Map<PluginSection, MarketPlugin[]>(
    PLUGIN_SECTIONS.map((section) => [section, []]),
  );
  for (const plugin of list.plugins) {
    const section = sectionOf(plugin);
    if (section !== undefined) {
      table.get(section)?.push(plugin);
    }
  }
  for (const plugins of table.values()) {
    plugins.sort((left, right) => left.id.localeCompare(right.id));
  }
  return table;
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
