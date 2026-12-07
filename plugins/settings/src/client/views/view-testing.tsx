import type { Locale, ModelHandle } from '@openatelier/sdk';
import { LocaleProvider, themeTokens, type ViewProps } from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';

// 只给设置插件自己的视图组件测试用

const SIZE = { width: 500, height: 800, cols: 0, rows: 0 };
const NO_CAPABILITIES = { has: () => false };

/** 把一个视图渲染出来（默认中文界面）；这条测试结束时自己卸掉。 */
export function mountView(element: ReactNode, locale: Locale = 'zh-CN'): void {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() => root.render(<LocaleProvider locale={locale}>{element}</LocaleProvider>));
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  onTestFinished(() => {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    act(() => root.unmount());
    container.remove();
  });
}

/** 一个卡里的视图拿到的参数：给一个模型，别的用固定的。 */
export function viewProps<Handle extends ModelHandle>(model: Handle): ViewProps<Handle> {
  return {
    model,
    size: SIZE,
    isFocused: true,
    isActive: true,
    isReadOnly: false,
    theme: themeTokens,
    platform: NO_CAPABILITIES,
  };
}
