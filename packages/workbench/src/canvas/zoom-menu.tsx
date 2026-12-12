import type { Camera, ZoomCommand } from '@openatelier/client-core';
import { formatMessage } from '@openatelier/sdk';
import {
  placeFromBar,
  useText,
  avoidContract,
  overlaysContract,
  type MenuEntry,
} from '@openatelier/ui';
import { useLayoutEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { messages } from '../messages.ts';
import { useShellShortcutLabel } from '../shortcuts/shell-bindings.ts';
import { CANVAS_COMMANDS } from './canvas-commands.ts';
import { FLOATING_BAR_SELECTOR } from '../overlay/overlay-store.ts';
import { useCanvasUi } from './canvas-ui-store.ts';
import { arrangeMenuEntries, useArrangeCards } from './arrange-cards.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import { frameCards, showAllCards } from './reveal-card.ts';
import { zoomAroundCenter } from './zoom-levels.ts';
import { useShellService } from '../shell-service.ts';

const PLAIN_BUTTON = 'button';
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

/**
 * 菜单的五行（设计第 3.6 节）：看全部、对准当前卡、缩放到 100%、放大、缩小，右边写快捷键（用户改过的照改过的写）。
 * 没有选中的卡时「对准当前卡」点不了。
 */
function useZoomEntries(): (environment: CanvasEnvironment) => MenuEntry[] {
  const text = useText(messages);
  const focusedCardId = useCanvasUi((state) => state.focusedCardId);
  const showAllKey = useShellShortcutLabel(CANVAS_COMMANDS.showAllCards);
  const frameCardKey = useShellShortcutLabel(CANVAS_COMMANDS.frameCard);
  const zoomInKey = useShellShortcutLabel(CANVAS_COMMANDS.zoomIn);
  const zoomOutKey = useShellShortcutLabel(CANVAS_COMMANDS.zoomOut);
  const zoomResetKey = useShellShortcutLabel(CANVAS_COMMANDS.zoomReset);
  return (environment) => {
    const focused = environment.canvas.getState().cards.find((card) => card.id === focusedCardId);
    const zoomEntry = (id: ZoomCommand, label: string, shortcutLabel: string | undefined) => ({
      kind: 'item' as const,
      id,
      label,
      shortcutLabel,
      onSelect: () => zoomAroundCenter(environment, id),
    });
    return [
      {
        kind: 'item',
        id: 'showAllCards',
        label: text.showAllCards,
        shortcutLabel: showAllKey,
        onSelect: () => showAllCards(environment),
      },
      {
        kind: 'item',
        id: 'frameCard',
        label: text.frameCard,
        shortcutLabel: frameCardKey,
        isDisabled: focused === undefined,
        onSelect: () => {
          if (focused !== undefined) {
            frameCards(environment, [focused.rect]);
          }
        },
      },
      zoomEntry('zoomReset', text.zoomReset, zoomResetKey),
      zoomEntry('zoomIn', text.zoomIn, zoomInKey),
      zoomEntry('zoomOut', text.zoomOut, zoomOutKey),
    ];
  };
}

/**
 * 缩放比例和缩放菜单（需求 0189、0191）：按钮上写此刻的缩放比例，点开是缩放菜单（看全部 ⇧⌘1、对准当前卡 ⇧⌘2、缩放到 100% ⌘0、放大 ⌘=、缩小 ⌘-，下面是一键整理那三种）。
 * 放在浮岛上（需求 0195）：菜单从浮岛往画布里面弹（浮岛在下边往上、在上边往下），不压住浮岛，从浮岛那一侧长出来、关时缩回去（需求 0196）；样子由浮岛给 `className`。
 */
export function ZoomMenuButton(props: { readonly className: string }): ReactNode {
  const environment = useCanvasEnvironment();
  const text = useText(messages);
  const { openMenu } = useShellService(overlaysContract);
  const avoid = useShellService(avoidContract);
  const buttonRef = useZoomPercentText(text.zoomLevel);
  const entriesOf = useZoomEntries();
  const arrangeCards = useArrangeCards();
  const openZoomMenu = (event: MouseEvent<HTMLButtonElement>): void => {
    const button = event.currentTarget;
    const bounds = button.getBoundingClientRect();
    const bar = button.closest(FLOATING_BAR_SELECTOR);
    const { edge } = avoid.current();
    const fromIsland =
      bar === null
        ? {}
        : {
            place: placeFromBar(bar, button, edge),
            growFromEdge: edge,
          };
    openMenu({
      anchor: { x: bounds.left, y: bounds.top },
      label: text.zoomMenu,
      entries: [...entriesOf(environment), ...arrangeMenuEntries(arrangeCards, text)],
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
