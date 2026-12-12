import { parseVersion, PLUGIN_API_LEVELS, type AppInfo } from '@openatelier/sdk';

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
