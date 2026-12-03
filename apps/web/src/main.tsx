import { createClientRoot, startWorkbench } from '@openatelier/client-core';
import { localeFromLanguageTag, type PlatformCapabilities } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { defaultCanvasName, Workbench } from '@openatelier/workbench';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// 浏览器页面没有窗口控制、原生对话框这些可选的平台能力
const BROWSER_PLATFORM: PlatformCapabilities = { has: () => false };
const FIRST_CANVAS_ICON = 'layout-dashboard';
const FIRST_CANVAS_POSITION = 1;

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
  const runtime = await startWorkbench({
    root,
    firstCanvas: {
      name: defaultCanvasName(locale, FIRST_CANVAS_POSITION),
      icon: FIRST_CANVAS_ICON,
    },
  });
  // 正式构建里 MODE 是 production，这一段连同示例卡片和测试钩子在打包时整个去掉
  if (import.meta.env.MODE !== 'production') {
    const [demoCards, { installTestHook }] = await Promise.all([
      import('@openatelier/plugin-demo-cards'),
      import('./test-hook.ts'),
    ]);
    root.plugin(demoCards);
    installTestHook(runtime, () =>
      root.logger.buffer
        .filter((message) => message.type === 'error')
        .map((message) => String(message.args[0])),
    );
  }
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
