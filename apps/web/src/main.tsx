import { createClientRoot, startWorkbench, WORKBENCH_DATABASE } from '@openatelier/client-core';
import * as agents from '@openatelier/plugin-agents';
import * as chatRenderers from '@openatelier/plugin-chat-renderers';
import { localeFromLanguageTag, type PlatformCapabilities } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { firstCanvasOf, unreadableCanvasOf, Workbench } from '@openatelier/workbench';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import manifest from '../package.json' with { type: 'json' };
import { createBrowserStoragePlatform } from './storage/browser-platform.ts';
import { installFullScreenShortcut } from './window-full-screen.ts';

// 浏览器页面没有窗口控制、原生对话框这些可选的平台能力
const BROWSER_PLATFORM: PlatformCapabilities = { has: () => false };
/** 冷启动计时的起点：读存储、修数据、建模型，到卡片画出来。性能测试从它量起。 */
const STORAGE_READ_MARK = 'openatelier:storage-read-start';

async function start(): Promise<void> {
  const root = createClientRoot();
  root.logger.exporter({
    export: (message) => {
      const log = message.type === 'error' ? console.error : console.warn;
      if (message.type === 'error' || message.type === 'warn') {
        log(`[${message.name}]`, ...message.args);
      }
    },
  });
  const locale = localeFromLanguageTag(navigator.language);
  // 正式构建里 MODE 是 production，这一段连同示例卡片和测试钩子在打包时整个去掉
  const testing = import.meta.env.MODE === 'production' ? undefined : await import('./testing.ts');
  performance.mark(STORAGE_READ_MARK);
  const platform = await createBrowserStoragePlatform({
    onError: (error) => root.logger('storage').error('编辑锁出错了', error),
  });
  const runtime = await startWorkbench({
    root,
    firstCanvas: firstCanvasOf(locale),
    unreadableCanvas: unreadableCanvasOf(locale),
    platform: testing?.faults.wrap(platform) ?? platform,
    appVersion: manifest.version,
  });
  root.plugin(agents);
  root.plugin(chatRenderers);
  if (testing !== undefined) {
    root.plugin(testing.demoCards);
    testing.installTestHook(runtime, {
      logs: (type) =>
        root.logger.buffer
          .filter((message) => message.type === type)
          .map((message) => String(message.args[0])),
      faults: testing.faults,
      databaseName: WORKBENCH_DATABASE,
    });
  }
  installFullScreenShortcut((error) => root.logger('window').error('全屏没切成', error));
  const container = document.querySelector('#root');
  if (container === null) {
    throw new Error('页面里没有 #root');
  }
  createRoot(container).render(
    <StrictMode>
      <Workbench runtime={runtime} locale={locale} platform={BROWSER_PLATFORM} />
    </StrictMode>,
  );
  // 冒烟测试靠它确认脚本在浏览器里真的执行完了
  document.body.dataset.ready = 'true';
}

start().catch((error: unknown) => {
  console.error('工作台没能启动', error);
});
