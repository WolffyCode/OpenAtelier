import {
  AppearanceRuntimeService,
  createClientRoot,
  createMemoryPage,
  startWorkbench,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { Context } from '@openatelier/sdk';
import { createMemoryConfig, type MemoryConfig } from '@openatelier/testkit';
import '@openatelier/ui/theme.css';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { liveKeyboard, liveLocale } from './live-settings.ts';
import { LiveWorkbench } from './live-workbench.tsx';

// 只给浏览器端自己的组件测试用：真的工作台装上真的插件，看它们合在一起的样子

const NO_CAPABILITIES = { has: () => false };
const SYSTEM_LANGUAGE = 'zh-CN';
const PLATFORM = 'mac';
const WINDOW = { width: 1200, height: 800 };
// 系统固定是深色，不跟着跑测试的这台机器
const DARK_SYSTEM = { current: () => 'dark' as const, subscribe: () => () => {} };

/**
 * 起工作台、装上插件，把界面画出来；这条测试结束时卸掉。配置是内存里的一份，语言和快捷键跟着它变，跟真的入口一样；
 * 系统是中文的 Mac。
 */
export async function renderWithPlugins(install: (root: Context) => void): Promise<{
  root: Context;
  runtime: WorkbenchRuntime;
  config: MemoryConfig;
  appearance: AppearanceRuntimeService;
}> {
  await page.viewport(WINDOW.width, WINDOW.height);
  const root = createClientRoot();
  const config = createMemoryConfig();
  root.provide('config', config);
  const runtime = await startWorkbench({
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    appVersion: '0.0.0-test',
  });
  // 跟真的入口一样有 ctx.appearance（需求 0103），要它的插件（设置）才装得上；样式由测试的 setupFiles 贴好了默认的
  const appearance = new AppearanceRuntimeService(root, {
    config,
    themes: runtime.themes,
    colorScheme: DARK_SYSTEM,
  });
  install(root);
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
