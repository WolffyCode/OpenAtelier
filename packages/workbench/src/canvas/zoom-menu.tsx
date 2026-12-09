import type { Camera, ZoomCommand } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { useLayoutEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { messages } from '../messages.ts';
import { useShellShortcutLabel } from '../shortcuts/shell-bindings.ts';
import { placeFromIsland } from '../island/place-from-island.ts';
import { useUi, useUiStore, type MenuEntry } from '../ui-store.ts';
import { useCanvasEnvironment } from './canvas-environment.ts';
import { zoomAroundCenter } from './zoom-levels.ts';

const PLAIN_BUTTON = 'button';
const ISLAND_SELECTOR = '[data-island-edge]';
const PERCENT = 100;

/** 缩放比例：缩放中每帧都在变，直接改字，不重画（需求 0186：平移、缩放不走 React）。 */
function useZoomPercentText(template: string): RefObject<HTMLButtonElement | null> {
  const { camera } = useCanvasEnvironment();
  const buttonRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = buttonRef.current;
    if (button === null) {
      return undefined;
    }
    let shown = Number.NaN;
    const paint = (current: Camera): void => {
      const percent = Math.round(current.zoom * PERCENT);
      if (percent !== shown) {
        shown = percent;
        button.textContent = formatMessage(template, { percent });
      }
    };
    paint(camera.get());
    return camera.subscribe(paint);
  }, [camera, template]);
  return buttonRef;
}

/** 菜单的三行：放大、缩小、缩放到 100%，右边写快捷键（用户改过的照改过的写）。 */
function useZoomEntries(): (run: (command: ZoomCommand) => void) => MenuEntry[] {
  const text = useText(messages);
  const zoomInKey = useShellShortcutLabel('zoomIn');
  const zoomOutKey = useShellShortcutLabel('zoomOut');
  const zoomResetKey = useShellShortcutLabel('zoomReset');
  return (run) => [
    {
      kind: 'item',
      id: 'zoomReset',
      label: text.zoomReset,
      shortcutLabel: zoomResetKey,
      onSelect: () => run('zoomReset'),
    },
    {
      kind: 'item',
      id: 'zoomIn',
      label: text.zoomIn,
      shortcutLabel: zoomInKey,
      onSelect: () => run('zoomIn'),
    },
    {
      kind: 'item',
      id: 'zoomOut',
      label: text.zoomOut,
      shortcutLabel: zoomOutKey,
      onSelect: () => run('zoomOut'),
    },
  ];
}

/**
 * 缩放比例和缩放菜单（需求 0189）：按钮上写此刻的缩放比例，点开是缩放菜单（缩放到 100% ⌘0、放大 ⌘=、缩小 ⌘-）。
 * 放在浮岛上（需求 0195）：菜单从浮岛往画布里面弹（浮岛在下边往上、在上边往下），不压住浮岛，从浮岛那一侧长出来、关时缩回去（需求 0196）；样子由浮岛给 `className`。
 */
export function ZoomMenuButton(props: { readonly className: string }): ReactNode {
  const environment = useCanvasEnvironment();
  const text = useText(messages);
  const ui = useUiStore();
  const openMenu = useUi((state) => state.openMenu);
  const buttonRef = useZoomPercentText(text.zoomLevel);
  const entriesOf = useZoomEntries();
  const openZoomMenu = (event: MouseEvent<HTMLButtonElement>): void => {
    const button = event.currentTarget;
    const bounds = button.getBoundingClientRect();
    const bar = button.closest(ISLAND_SELECTOR);
    const { edge } = ui.getState().islandPlacement;
    const fromIsland =
      bar === null
        ? {}
        : {
            place: placeFromIsland({ current: bar }, { current: button }, edge),
            growFromEdge: edge,
          };
    openMenu({
      anchor: { x: bounds.left, y: bounds.top },
      label: text.zoomMenu,
      entries: entriesOf((command) => zoomAroundCenter(environment, command)),
      opener: button,
      ...fromIsland,
    });
  };
  return (
    <button
      ref={buttonRef}
      type={PLAIN_BUTTON}
      className={props.className}
      aria-haspopup
      title={text.zoomMenu}
      data-zoom-level
      onClick={openZoomMenu}
    />
  );
}
