import type { PluginInfo } from '@openatelier/protocol';

/** 前端半和某台 host 的对接结果。 */
export type PluginLink =
  'linked' | 'not-installed' | 'not-running' | 'contract-mismatch' | 'unknown';

/**
 * 判断目标插件在这台 host 上能否对接。表为 null 时未知；先判断没安装、没运行，再比双方都有的契约级别。
 * plugins 来自 HostConnectionInfo，pluginId 是服务所属的插件 id；pageContract 是页面清单的契约，没装或没声明则传 undefined。
 * 不比较版本号，也不判断连接是否在线。没有契约只跳过级别比较，不能跳过没安装或没运行。
 */
export function pluginLinkOf(
  plugins: readonly PluginInfo[] | null,
  pluginId: string,
  pageContract: number | undefined,
): PluginLink {
  if (plugins === null) {
    return 'unknown';
  }
  const plugin = plugins.find((entry) => entry.id === pluginId);
  if (plugin === undefined) {
    return 'not-installed';
  }
  if (plugin.state !== 'running') {
    return 'not-running';
  }
  const hasMismatch =
    pageContract !== undefined && plugin.contract !== undefined && pageContract !== plugin.contract;
  return hasMismatch ? 'contract-mismatch' : 'linked';
}

/** 对接结果是否允许调用；连接在线与服务状态由调用方另外判断。 */
export function isPluginLinkUsable(link: PluginLink): boolean {
  return link === 'linked' || link === 'unknown';
}
