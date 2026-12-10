/**
 * 只给软件更新的自动测试用的几个开关（需求 0226；更新地址是 0225 的）。正式构建打主进程时，`scripts/release/bundles.ts` 把这个文件
 * 整个换成 {@link readTestHooks} 永远给 undefined 的版本，产物里没有这几个变量名，打包检查再核一遍：要是在运行时
 * 读环境变量，正式版里谁设一个变量，就能让它不报起好、自己退回去。只有 `pnpm package:app --test` 打的测试包
 * （`app.json` 里 `hasTestHooks: true` 的那种）带着这份。没打包的开发版也用这份，但开发版不装更新，碰不到。
 */

/** 几个开关的变量名。打包检查拿它们核正式包里没有（host.js 里不管哪种包都不该有）。 */
export const TEST_HOOK_VARIABLES = {
  /** 这一版不写起好标记：验「起不来自动退回」。值是完整版本号。 */
  skipHealthyVersion: 'OPENATELIER_TEST_SKIP_HEALTHY_VERSION',
  /** 换包脚本直接执行新包的主程序，不经 `open`：环境变量才带得进去，也不进程序坞。值是 `1`。 */
  launchDirectly: 'OPENATELIER_TEST_LAUNCH_DIRECTLY',
  /** 去哪查更新：换成本机的假 GitHub（0225）。主进程写进交给 host 的更新上下文，host 自己不读测试变量。 */
  updateBaseUrl: 'OPENATELIER_UPDATE_BASE_URL',
} as const;

const SWITCH_ON = '1';

export interface DesktopTestHooks {
  readonly skipHealthyVersion: string | undefined;
  readonly isLaunchedDirectly: boolean;
  readonly updateBaseUrl: string | undefined;
}

/** 测试包和开发版：读这几个开关。正式包里这个函数永远给 undefined。 */
export function readTestHooks(environment: NodeJS.ProcessEnv): DesktopTestHooks | undefined {
  return {
    skipHealthyVersion: environment[TEST_HOOK_VARIABLES.skipHealthyVersion],
    isLaunchedDirectly: environment[TEST_HOOK_VARIABLES.launchDirectly] === SWITCH_ON,
    updateBaseUrl: environment[TEST_HOOK_VARIABLES.updateBaseUrl],
  };
}
