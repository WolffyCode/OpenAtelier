import { notificationsContract, settingsEntryContract } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { useCanvasEnvironment } from './canvas/canvas-environment.ts';
import { useDrag } from './canvas/drag-store.ts';
import { OverlayLayer } from './overlay/overlay-layer.tsx';
import { renderInWorkbench } from './testing.tsx';
import { useCanvasRuntime } from './canvas/canvas-runtime.ts';
import { useCanvasUi } from './canvas/canvas-ui-store.ts';
import { useIsland } from './island/island-store.ts';
import { useOverlays } from './overlay/overlay-store.ts';
import { useSettingsRuntime } from './settings/settings-runtime.ts';
import { useSettingsUiStore } from './settings/settings-ui-store.ts';
import { useWorkbench } from './workbench-context.ts';
import { useShellService } from './shell-service.ts';

const BREAK_LABEL = '出事';
const PLAIN_BUTTON = 'button';
const toast = page.getByRole('status');

// 这些 hook 都只能在它们的 Provider 里面用；在外面用是写错了，要立刻大声报错
const GUARDED_HOOKS: readonly { readonly name: string; readonly use: () => unknown }[] = [
  { name: 'useWorkbench', use: useWorkbench },
  { name: 'useOverlays', use: () => useOverlays((state) => state.menu) },
  { name: 'useIsland', use: () => useIsland((state) => state.placement) },
  { name: 'useCanvasUi', use: () => useCanvasUi((state) => state.focusedCardId) },
  { name: 'useSettingsUiStore', use: useSettingsUiStore },
  { name: 'useCanvasRuntime', use: useCanvasRuntime },
  { name: 'useSettingsRuntime', use: useSettingsRuntime },
  { name: 'useShellService', use: () => useShellService(settingsEntryContract) },
  { name: 'useCanvasEnvironment', use: useCanvasEnvironment },
  { name: 'useDrag', use: () => useDrag((state) => state.ghost) },
];

/** 把一个会抛错的组件渲染出来，返回它抛的错。 */
function errorFromRendering(element: ReactNode): unknown {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  // React 会把渲染时抛的错往控制台打一遍，测试里不用看
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let thrown: unknown;
  try {
    act(() => root.render(element));
  } catch (error) {
    thrown = error;
  }
  consoleError.mockRestore();
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  act(() => root.unmount());
  container.remove();
  return thrown;
}

describe('上下文的边界', () => {
  test.each(GUARDED_HOOKS)('在工作台外面用 $name 会报错', ({ use }) => {
    function Outside(): ReactNode {
      use();
      return null;
    }
    const thrown = errorFromRendering(<Outside />);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toHaveProperty('message', expect.stringMatching(/只能在/));
  });
});

function Breaker(props: { readonly fail: () => unknown }): ReactNode {
  const { reportFailure } = useShellService(notificationsContract);
  return (
    <>
      <button type={PLAIN_BUTTON} onClick={() => reportFailure(props.fail())}>
        {BREAK_LABEL}
      </button>
      <OverlayLayer />
    </>
  );
}

describe('命令失败的提示', () => {
  test('是 Error 时提示它的消息', async () => {
    const { runtime, unmount } = await renderInWorkbench(
      <Breaker fail={() => new Error('那里放不下')} />,
    );
    await userEvent.click(page.getByRole('button', { name: BREAK_LABEL }));
    await expect.element(toast).toHaveTextContent('操作没成功：那里放不下');
    await unmount();
    await runtime.dispose();
  });

  test('抛出来的不是 Error 时，把它转成文字提示', async () => {
    const { runtime, unmount } = await renderInWorkbench(<Breaker fail={() => '光秃秃一句话'} />);
    await userEvent.click(page.getByRole('button', { name: BREAK_LABEL }));
    await expect.element(toast).toHaveTextContent('操作没成功：光秃秃一句话');
    await unmount();
    await runtime.dispose();
  });
});
