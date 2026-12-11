import { join } from 'node:path';
import { PRIVATE_WORKSPACES_DIRECTORY } from '@openatelier/protocol';
import { parseVersion, PLUGIN_API_LEVELS, type AppInfo, type HostPaths } from '@openatelier/sdk';

const MAC_PLATFORM = 'darwin';

/** host 上的 `ctx.app`：软件的版本和通道、主机这一侧的插件接口级别范围、按 host 这台机器认的键盘。 */
export function hostAppInfoOf(appVersion: string): AppInfo {
  const { channel } = parseVersion(appVersion);
  return {
    version: appVersion,
    channel,
    pluginApi: PLUGIN_API_LEVELS.host,
    keyboardPlatform: process.platform === MAC_PLATFORM ? 'mac' : 'other',
  };
}

/** host 上的 `ctx.paths`：插件私有工作区放在 host 主目录下的哪里。 */
export function hostPathsOf(home: string): HostPaths {
  return { privateWorkspaces: join(home, PRIVATE_WORKSPACES_DIRECTORY) };
}
