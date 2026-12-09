import type { CanvasId } from '@openatelier/sdk';
import type { PlaceMenu } from '@openatelier/ui';
import { useCallback, useState, type ReactNode, type RefObject } from 'react';
import { CanvasList } from '../canvases/canvas-list.tsx';
import { OpenCanvasEditor } from '../canvases/open-canvas-editor.tsx';
import type { IslandEdge } from './island-geometry.ts';
import { placeFromIsland } from './place-from-island.ts';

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
  // 弹出时才去拿浮岛和画布按钮：面板打开的那一刻它们一定已经画出来了
  const place: PlaceMenu = (popup) =>
    placeFromIsland(barRef.current, canvasButtonRef.current, edge)(popup);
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
