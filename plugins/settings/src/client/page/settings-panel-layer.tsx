import { useEffect, type ReactNode } from 'react';
import type { SettingsPage } from '../registry/settings-page.ts';
import { useSettingsState } from './settings-hooks.ts';
import { SettingsPanel, useSettingsPanelPhase } from './settings-panel.tsx';
import { SettingsRuntimeContext, type SettingsRuntime } from './settings-runtime.ts';

// 面板层里的根：跟着设置开没开播长出来、缩回去，缩完交给外面撤掉这一层
function PanelInLayer(props: { readonly onClosed: () => void }): ReactNode {
  const { onClosed } = props;
  const panel = useSettingsPanelPhase(useSettingsState().isOpen);
  useEffect(() => {
    if (!panel.isShown) {
      onClosed();
    }
  }, [panel.isShown, onClosed]);
  return panel.isShown ? (
    <SettingsPanel isClosing={panel.isClosing} onClosed={panel.onClosed} />
  ) : null;
}

/**
 * 设置只在开着和缩回齿轮的那段挂面板层（需求 0269）：面板层有人时画布整块 `inert`、画布的键截下，所以一开就挂，缩回去的动画播完
 * 就撤。`mountPanel` 挂上交进来的根，回撤掉的函数。
 */
export function followPanelLayer(
  runtime: SettingsRuntime,
  mountPanel: (render: () => ReactNode) => () => void,
): void {
  const { page } = runtime;
  let unmount: (() => void) | undefined;
  const handleClosed = (): void => {
    // 缩到一半又打开了：接着挂着
    if (!page.getState().isOpen) {
      unmount?.();
      unmount = undefined;
    }
  };
  const render = (): ReactNode => (
    <SettingsRuntimeContext value={runtime}>
      <PanelInLayer onClosed={handleClosed} />
    </SettingsRuntimeContext>
  );
  const follow = (): void => {
    if (isOpenWithoutPanel(page, unmount)) {
      unmount = mountPanel(render);
    }
  };
  page.subscribe(follow);
  follow();
}

function isOpenWithoutPanel(page: SettingsPage, unmount: (() => void) | undefined): boolean {
  return page.getState().isOpen && unmount === undefined;
}
