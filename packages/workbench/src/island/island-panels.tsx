import type { CanvasId } from '@openatelier/sdk';
import { useCallback, useState, type ReactNode, type RefObject } from 'react';
import { CanvasList } from '../canvases/canvas-list.tsx';
import { OpenCanvasEditor } from '../canvases/open-canvas-editor.tsx';
import { islandPopoverPlacement, type IslandBox, type IslandEdge } from './island-geometry.ts';
import type { PlacePopover } from './use-island-popover.ts';

/** 从浮岛弹出的面板：画布列表，或者给一张画布起名换图标的面板。同一时间只有一个。 */
type IslandPanel =
  | { readonly kind: 'list' }
  | { readonly kind: 'editor'; readonly canvasId: CanvasId; readonly isNew: boolean };

/** 浮岛上开着哪个面板、怎么开关。 */
export interface IslandPanels {
  readonly panel: IslandPanel | null;
  /** 列表正在缩回浮岛里。 */
  readonly isClosing: boolean;
  readonly toggleList: () => void;
  readonly openEditor: (canvasId: CanvasId, isNew: boolean) => void;
  /** 收起：列表播完缩回去的动画再拿掉。 */
  readonly close: () => void;
  /** 马上拿掉，不播动画：拖浮岛、收成圆点、开设置时。 */
  readonly closeNow: () => void;
  readonly handleExited: () => void;
}

/** 浮岛面板的开关状态（需求 0196）。 */
export function useIslandPanels(): IslandPanels {
  const [panel, setPanel] = useState<IslandPanel | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const closeNow = useCallback(() => {
    setPanel(null);
    setIsClosing(false);
  }, []);
  const close = useCallback(() => setIsClosing(true), []);
  const toggleList = useCallback(() => {
    if (panel?.kind === 'list') {
      setIsClosing(true);
      return;
    }
    setIsClosing(false);
    setPanel({ kind: 'list' });
  }, [panel]);
  const openEditor = useCallback((canvasId: CanvasId, isNew: boolean) => {
    setIsClosing(false);
    setPanel({ kind: 'editor', canvasId, isNew });
  }, []);
  return { panel, isClosing, toggleList, openEditor, close, closeNow, handleExited: closeNow };
}

function boxOf(element: Element): IslandBox {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
}

/**
 * 从浮岛上 `anchor` 那个按钮弹出的东西放在哪：往画布里面弹、跟浮岛同侧对齐（`islandPopoverPlacement`）。
 * 弹出时才量浮岛和按钮的框；它们不在了就放在窗口左上角。
 */
function placeFromIsland(
  bar: RefObject<HTMLElement | null>,
  anchor: RefObject<HTMLElement | null>,
  edge: IslandEdge,
): PlacePopover {
  return (popup) => {
    if (bar.current === null || anchor.current === null) {
      return { left: 0, top: 0 };
    }
    const { x, y } = islandPopoverPlacement({
      edge,
      island: boxOf(bar.current),
      anchor: boxOf(anchor.current),
      popup,
      screen: { width: window.innerWidth, height: window.innerHeight },
    });
    return { left: x, top: y };
  };
}

/** 画出浮岛上开着的面板，从画布按钮那里弹出。 */
export function IslandPanelView(props: {
  readonly panels: IslandPanels;
  readonly barRef: RefObject<HTMLElement | null>;
  readonly canvasButtonRef: RefObject<HTMLElement | null>;
  readonly edge: IslandEdge;
}): ReactNode {
  const { panels, barRef, canvasButtonRef, edge } = props;
  const { panel } = panels;
  if (panel === null) {
    return null;
  }
  const place = placeFromIsland(barRef, canvasButtonRef, edge);
  if (panel.kind === 'editor') {
    return (
      <OpenCanvasEditor
        key={panel.canvasId}
        canvasId={panel.canvasId}
        isNew={panel.isNew}
        edge={edge}
        place={place}
        onClose={panels.closeNow}
      />
    );
  }
  return (
    <CanvasList
      edge={edge}
      place={place}
      openerRef={canvasButtonRef}
      isClosing={panels.isClosing}
      onClose={panels.close}
      onExited={panels.handleExited}
      onEdit={panels.openEditor}
    />
  );
}
