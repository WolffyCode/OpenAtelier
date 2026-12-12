import {
  PluginTable,
  AppearanceRuntimeService,
  createClientRoot,
  createMemoryPage,
  startWorkbench,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  createTestLocalHost,
  createTestPageLoader,
  TEST_APP,
} from '@openatelier/client-core/testing';
import type { AppInfo, Context } from '@openatelier/sdk';
import {
  createMemoryConfig,
  createMemoryState,
  createRecordingClipboard,
  installTestPlugins,
  type MemoryConfig,
  type TestPlugin,
} from '@openatelier/testkit';
import '@openatelier/ui/theme.css';
import { installSystemSettings, systemSettingsLinksOf } from '@openatelier/workbench';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { liveKeyboard, liveLocale } from './live-settings.ts';
import { LiveWorkbench } from './live-workbench.tsx';

// 只给浏览器端自己的组件测试用：真的工作台、壳子的系统设置页签，装上真的插件，看它们合在一起的样子

const NO_CAPABILITIES = { has: () => false };
const SYSTEM_LANGUAGE = 'zh-CN';
const PLATFORM = 'mac';
const WINDOW = { width: 1200, height: 800 };
// 系统固定是深色，不跟着跑测试的这台机器
const DARK_SYSTEM = { current: () => 'dark' as const, subscribe: () => () => {} };

/** {@link renderWithPlugins} 装什么。 */
export interface PluginsToRender {
  /** 插件要的、工作台不提供的服务（比如假文件服务），在装插件之前放到根上。 */
  readonly services?: (root: Context) => void;
  /** 经页面加载器装的插件：假本机 host 的注册表里登记一条，跟真的入口一样按地址取、起名、挂身份（需求 0242）。 */
  readonly plugins: readonly TestPlugin[];
  /** `ctx.app`；不写是测试用的那份。 */
  readonly app?: AppInfo;
}

/**
 * 起工作台、装上插件，把界面画出来；这条测试结束时卸掉。配置是内存里的一份，语言和快捷键跟着它变，跟真的入口一样；
 * 插件状态是内存里的一份，系统剪贴板只记下写了什么；系统是中文的 Mac。
 * @throws 有插件没起来时，带上它的诊断
 */
export async function renderWithPlugins(setup: PluginsToRender): Promise<{
  root: Context;
  runtime: WorkbenchRuntime;
  config: MemoryConfig;
  appearance: AppearanceRuntimeService;
}> {
  await page.viewport(WINDOW.width, WINDOW.height);
  const root = createClientRoot();
  const config = createMemoryConfig();
  root.provide('config', config);
  root.provide('state', createMemoryState());
  root.provide('clipboard', createRecordingClipboard().clipboard);
  const pluginTable = new PluginTable();
  const host = createTestLocalHost({ root });
  const pages = createTestPageLoader({ root, pluginTable, host });
  const runtime = await startWorkbench({
    pluginTable,
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'alert' },
    platform: createMemoryPage().platform,
    app: setup.app ?? TEST_APP,
  });
  // 跟真的入口一样有 ctx.appearance（需求 0103），设置的系统页签要等它；样式由测试的 setupFiles 贴好了默认的
  const appearance = new AppearanceRuntimeService(root, {
    config,
    themes: runtime.themes,
    colorScheme: DARK_SYSTEM,
  });
  setup.services?.(root);
  // 跟真的入口一样，设置的系统页签由壳子在装插件之前登记（需求 0235）
  await installSystemSettings(root, runtime.settingsTabs, systemSettingsLinksOf(runtime));
  await installTestPlugins({ ...pages, host }, setup.plugins);
  const container = document.createElement('div');
  container.style.height = `${WINDOW.height}px`;
  document.body.append(container);
  const reactRoot = createRoot(container);
  reactRoot.render(
    <LiveWorkbench
      runtime={runtime}
      locale={liveLocale(config, SYSTEM_LANGUAGE)}
      platform={NO_CAPABILITIES}
      keyboard={liveKeyboard(config, PLATFORM)}
    />,
  );
  onTestFinished(async () => {
    reactRoot.unmount();
    container.remove();
    await runtime.dispose();
  });
  return { root, runtime, config, appearance };
}
