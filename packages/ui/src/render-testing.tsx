import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { onTestFinished } from 'vitest';

// 只给 ui 自己的组件测试用

/** 把一段界面渲染出来；测试结束时自己卸掉。 */
export function renderForTest(element: ReactNode): HTMLElement {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  onTestFinished(() => {
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    act(() => root.unmount());
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
    container.remove();
  });
  return container;
}
