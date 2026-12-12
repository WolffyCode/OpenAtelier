import type { Locale, ModelHandle } from '@openatelier/sdk';
import { LocaleProvider, themeTokens, type ViewProps } from '@openatelier/ui';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';

// 只给设置的系统页签自己的视图组件测试用

const SIZE = { width: 500, height: 800, cols: 0, rows: 0 };
const NO_CAPABILITIES = { has: () => false };

/** {@link mountView} 的选项。 */
interface MountOptions {
  /** 界面语言，默认中文。 */
  readonly locale?: Locale | undefined;
  /** 容器的高（像素）：视图要铺满一张卡的高度时给；不给就按内容。 */
  readonly height?: number;
}

/** 把一个视图渲染出来；这条测试结束时自己卸掉。 */
export function mountView(element: ReactNode, options: MountOptions = {}): void {
  const { locale = 'zh-CN', height } = options;
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  if (height !== undefined) {
    container.style.height = `${String(height)}px`;
    container.style.display = 'flex';
  }
  const root = createRoot(container);
  act(() => root.render(<LocaleProvider locale={locale}>{element}</LocaleProvider>));
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  onTestFinished(() => {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    act(() => root.unmount());
    container.remove();
  });
}

/** 一个卡里的视图拿到的参数：给一个模型（和卡的大小，不给用默认的），别的用固定的。 */
export function viewProps<Handle extends ModelHandle>(
  model: Handle,
  size: ViewProps['size'] = SIZE,
): ViewProps<Handle> {
  return {
    model,
    size,
    isFocused: true,
    isActive: true,
    isReadOnly: false,
    theme: themeTokens,
    platform: NO_CAPABILITIES,
  };
}
