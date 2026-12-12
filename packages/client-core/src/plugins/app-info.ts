import {
  parseVersion,
  PLUGIN_API_LEVELS,
  type AppInfo,
  type KeyboardPlatform,
} from '@openatelier/sdk';

/**
 * 页面上的 `ctx.app`（需求 0106、0250）：入口给完整版本号（构建时写进页面）和键盘按哪个系统认，通道从版本号里取，插件接口级别
 * 是页面这一侧的范围。
 * @throws 版本号不是完整写法时
 */
export function createClientAppInfo(input: {
  readonly version: string;
  readonly keyboardPlatform: KeyboardPlatform;
}): AppInfo {
  const { channel } = parseVersion(input.version);
  return {
    version: input.version,
    channel,
    pluginApi: PLUGIN_API_LEVELS.page,
    keyboardPlatform: input.keyboardPlatform,
  };
}
