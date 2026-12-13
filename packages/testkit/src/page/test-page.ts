import {
  createClientAppInfo,
  createPluginTestApis,
  type AppUpdateEntry,
} from '@openatelier/client-core';
import { UI_STEPS, type UiGroup, type UiRole } from '@openatelier/protocol';
import { TEST_APP, testRegistryEntryOf } from '@openatelier/client-core/testing';
import {
  renderLiveTestWorkbench,
  startTestKernel,
  type LiveTestWorkbenchView,
} from '@openatelier/workbench/testing';
import { createMemoryConfig, type MemoryConfig } from '../memory-config.ts';
import { installTestPlugins, type TestPlugin } from '../test-plugins.ts';

/** 装进测试页面的一个插件：照 {@link TestPlugin}，系统插件可以再写它担哪个角色。 */
export interface TestPagePlugin extends TestPlugin {
  readonly uiRole?: UiRole;
}

/**
 * {@link startTestPage} 的选项：装哪些插件、根上的配置、软件版本，和画工作台的那几样（系统语言、平台能力、动画）。界面语言、改过的
 * 快捷键跟着配置变，跟页面入口一样。
 */
export interface TestPageOptions extends LiveTestWorkbenchView {
  readonly plugins: readonly TestPagePlugin[];
  /** 内核配置门面转给的那一份；不给就是一份空的内存配置。 */
  readonly config?: MemoryConfig;
  /** 软件的完整版本号（`ctx.app.version`，通道从它取）；不给是测试用的那份。 */
  readonly appVersion?: string;
  /** 软件更新入口（需求 0291）：门面 `client-app-update` 转给它，用 `createFakeAppUpdate` 造；不给就当没连上。 */
  readonly appUpdate?: AppUpdateEntry;
}

/** 起好的测试页面。 */
export interface TestPage {
  /** 放整个工作台的元素。 */
  readonly container: HTMLElement;
  /** 根上的配置：测试经它摆好配置、看插件写了什么。 */
  readonly config: MemoryConfig;
  /**
   * 插件经 `ctx.testing.expose` 交的测试接口，用 `isApi` 认一下形状再交出来。
   * @throws 这个插件没交、或者形状不对时
   */
  testApi<Api extends object>(pluginId: string, isApi: (api: object) => api is Api): Api;
  /** 工作台日志里的错误。 */
  errors(): string[];
}

const TEST_GROUP_ID = 'test-page';

// 担角色的插件进版本组，跟页面入口收到的一样：角色契约只给担那个角色的插件提供
function uiGroupOf(plugins: readonly TestPagePlugin[]): UiGroup | undefined {
  const members = plugins.flatMap((plugin) => {
    if (plugin.uiRole === undefined) {
      return [];
    }
    const { version, generation } = testRegistryEntryOf({ id: plugin.id, apply: () => undefined });
    return [{ id: plugin.id, version, generation, role: plugin.uiRole, step: UI_STEPS.current }];
  });
  if (members.length === 0) {
    return undefined;
  }
  const requiredRoles = members.map(({ role }) => role);
  return { groupId: TEST_GROUP_ID, plugins: members, requiredRoles, reloadsLeft: 0 };
}

/**
 * 起一个内核页面（工作台运行时加界面，连一台假本机 host），把 `plugins` 照页面入口的路子装进去（放进假 host 的注册表、触发、
 * 加载器 import、apply），等它们都起好。插件的 `ctx.testing` 一直在。这条测试结束时卸掉界面、关掉运行时。
 * @throws 有插件没起来时，带上报给 host 的原因
 */
export async function startTestPage(options: TestPageOptions): Promise<TestPage> {
  const testing = createPluginTestApis();
  const config = options.config ?? createMemoryConfig();
  const uiGroup = uiGroupOf(options.plugins);
  // 只换版本号，键盘照测试用的那份
  const app =
    options.appVersion === undefined
      ? TEST_APP
      : createClientAppInfo({
          version: options.appVersion,
          keyboardPlatform: TEST_APP.keyboardPlatform,
        });
  const kernel = await startTestKernel({
    testing,
    config,
    ...(uiGroup === undefined ? {} : { uiGroup }),
    app,
    ...(options.appUpdate === undefined ? {} : { appUpdate: options.appUpdate }),
  });
  const { container } = await renderLiveTestWorkbench(kernel.runtime, config, options);
  await installTestPlugins({ ...kernel.pages, host: kernel.host }, options.plugins);
  const { root } = kernel.options;
  return {
    container,
    config,
    testApi: (pluginId, isApi) => {
      const api = testing.current()[pluginId];
      if (api === undefined || !isApi(api)) {
        throw new Error(`插件 ${pluginId} 没交测试接口，或者交的形状不对`);
      }
      return api;
    },
    errors: () =>
      root.logger.buffer
        .filter((message) => message.type === 'error')
        .map((message) => String(message.args[0])),
  };
}
