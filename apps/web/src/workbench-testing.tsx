import {
  createClientRoot,
  createMemoryPage,
  startWorkbench,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { Context, KeyboardSettings } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { Workbench } from '@openatelier/workbench';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';
import { page } from 'vitest/browser';

// 只给浏览器端自己的组件测试用：真的工作台装上真的插件，看它们合在一起的样子

const NO_CAPABILITIES = { has: () => false };
const LOCALE = 'zh-CN';
const WINDOW = { width: 1200, height: 800 };

/** 按 Mac 的习惯认键、没有改过的键。 */
export const MAC_KEYBOARD: KeyboardSettings = { platform: 'mac', overrides: {} };

/** 起工作台、装上插件，把界面画出来；这条测试结束时卸掉。 */
export async function renderWithPlugins(
  install: (root: Context) => void,
): Promise<{ root: Context; runtime: WorkbenchRuntime }> {
  await page.viewport(WINDOW.width, WINDOW.height);
  const root = createClientRoot();
  const runtime = await startWorkbench({
    root,
    firstCanvas: { name: '画布 1', icon: 'house' },
    unreadableCanvas: { name: '读不出来的画布', icon: 'triangle-alert' },
    platform: createMemoryPage().platform,
    appVersion: '0.0.0-test',
  });
  install(root);
  const container = document.createElement('div');
  container.style.height = `${WINDOW.height}px`;
  document.body.append(container);
  const reactRoot = createRoot(container);
  reactRoot.render(
    <Workbench
      runtime={runtime}
      locale={LOCALE}
      platform={NO_CAPABILITIES}
      keyboard={MAC_KEYBOARD}
    />,
  );
  onTestFinished(async () => {
    reactRoot.unmount();
    container.remove();
    await runtime.dispose();
  });
  return { root, runtime };
}
