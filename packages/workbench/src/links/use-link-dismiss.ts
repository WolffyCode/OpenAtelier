import { useEffect, useRef, type RefObject } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useLinkStore, type LinkUiState } from './link-store.ts';
import { panelAnchorOf } from './panel-placement.ts';

const ESCAPE = 'Escape';
const SECONDARY_BUTTON = 2;
const LINK_BUTTON = '[data-link-button]';
// 「选择已有」时点这些不算点空了：每张卡上的「开到这张」、底部的提示条
const PICK_SPOTS = '[data-pick-card], [data-pick-bar]';

// Esc 一层层退：先取消点选，再收起还没勾的「一起固定」，最后关面板，焦点回到「联动」按钮或页签
function escapeOnce(ui: LinkUiState, root: HTMLElement | null): boolean {
  if (ui.picking !== null) {
    ui.stopPicking();
    return true;
  }
  if (ui.pendingTogether !== null) {
    ui.holdTogether(null);
    return true;
  }
  if (ui.panel === null) {
    return false;
  }
  const anchor = panelAnchorOf(root, ui.panel);
  ui.closePanel();
  if (anchor instanceof HTMLElement) {
    anchor.focus({ preventScroll: true });
  }
  return true;
}

// 点选进行中：右键取消，交回真表示接着那次右键菜单不要出；点卡和提示条以外的地方不关不取消、提示条晃一下
function pressWhilePicking(ui: LinkUiState, event: PointerEvent): boolean {
  if (event.button === SECONDARY_BUTTON) {
    event.preventDefault();
    ui.stopPicking();
    return true;
  }
  const isOnPickSpot = event.target instanceof Element && event.target.closest(PICK_SPOTS) !== null;
  if (!isOnPickSpot) {
    ui.nudgePicking();
  }
  return false;
}

// 面板开着：面板里和「联动」按钮上不管（按钮自己开关、换卡），别处一按就关，按到的东西照常起作用
function pressWhileOpen(
  ui: LinkUiState,
  target: EventTarget | null,
  panel: HTMLElement | null,
): void {
  const isInPanel = target instanceof Node && panel?.contains(target) === true;
  const isOnLinkButton = target instanceof Element && target.closest(LINK_BUTTON) !== null;
  if (!isInPanel && !isOnLinkButton) {
    ui.closePanel();
  }
}

/**
 * 联动面板和「选择已有」点选的关闭规则（需求 0128）：都在按下的那一刻判断，不吞掉别人的点击；
 * 窗口失去焦点不关。`panelRef` 是面板本身，点它里面不关。
 */
export function useLinkDismiss(panelRef: RefObject<HTMLElement | null>): void {
  const store = useLinkStore();
  const { areaRef } = useCanvasEnvironment();
  const swallowMenuRef = useRef(false);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      // 输入法选字时的 Esc 是取消候选，不是关面板
      if (
        event.key === ESCAPE &&
        !event.isComposing &&
        escapeOnce(store.getState(), areaRef.current)
      ) {
        event.stopPropagation();
      }
    };
    const handlePointerDown = (event: PointerEvent): void => {
      const ui = store.getState();
      if (ui.picking !== null) {
        swallowMenuRef.current = pressWhilePicking(ui, event);
      } else if (ui.panel !== null) {
        pressWhileOpen(ui, event.target, panelRef.current);
      }
    };
    const handleContextMenu = (event: MouseEvent): void => {
      const isSwallowing = swallowMenuRef.current || store.getState().picking !== null;
      swallowMenuRef.current = false;
      if (isSwallowing) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('contextmenu', handleContextMenu, true);
    };
  }, [store, areaRef, panelRef]);
}
