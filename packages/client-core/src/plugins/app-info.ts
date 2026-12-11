import {
  parseVersion,
  PLUGIN_API_LEVELS,
  type AppInfo,
  type KeyboardPlatform,
} from '@openatelier/sdk';

/**
 * 页面上的 `ctx.app`（需求 0106）：入口给完整版本号（构建时写进页面）和键盘按哪个系统认，通道从版本号里取，接口级别
 * 就是本机的。`paths` 只有后台半有，前端半读它抛错。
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
    // AppInfo 换成两侧的范围归 K5（0238「旧东西由谁删」表）；这之前页面报页面那一侧的级别
    api: PLUGIN_API_LEVELS.page.level,
    keyboardPlatform: input.keyboardPlatform,
    get paths(): AppInfo['paths'] {
      throw new Error('前端半没有 host 上的目录：ctx.app.paths 只在后台半有');
    },
  };
}

/** 测试里用的 `ctx.app`：本机构建的写法，键盘按 Mac 认。标成没有副作用，正式构建里没人用它就整个摇掉。 */
export const TEST_APP: AppInfo = /* @__PURE__ */ createClientAppInfo({
  version: '0.0.0-alpha+test',
  keyboardPlatform: 'mac',
});
