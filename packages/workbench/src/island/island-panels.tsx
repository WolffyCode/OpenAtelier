import type { CanvasId } from '@openatelier/sdk';
import type { PlaceMenu } from '@openatelier/ui';
import { useCallback, useState, type ReactNode, type RefObject } from 'react';
import { CanvasList } from '../canvases/canvas-list.tsx';
import { OpenCanvasEditor } from '../canvases/open-canvas-editor.tsx';
import type { IslandEdge } from './island-geometry.ts';
import { placeFromIsland } from './place-from-island.ts';
import { UpdatePanel } from './update-panel.tsx';
import type { IslandUpdate } from './use-island-update.ts';

/** 从浮岛弹出的面板：画布列表、给一张画布起名换图标的面板、软件更新面板。同一时间只有一个。 */
type IslandPanel =
  | { readonly kind: 'list' }
  | { readonly kind: 'update' }
  | { readonly kind: 'editor'; readonly canvasId: CanvasId; readonly isNew: boolean };

/** 浮岛上开着哪个面板、怎么开关。 */
export interface IslandPanels {
  readonly panel: IslandPanel | null;
  /** 列表、更新面板正在缩回浮岛里。 */
  readonly isClosing: boolean;
  readonly toggleList: () => void;
  readonly toggleUpdate: () => void;
  /** 应用菜单的「检查更新…」：开着就留着，没开就打开。 */
  readonly openUpdate: () => void;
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
  const toggle = useCallback(
    (kind: 'list' | 'update') => {
      if (panel?.kind === kind) {
        setIsClosing(true);
        return;
      }
      setIsClosing(false);
      setPanel({ kind });
    },
    [panel],
  );
  const toggleList = useCallback(() => toggle('list'), [toggle]);
  const toggleUpdate = useCallback(() => toggle('update'), [toggle]);
  const openUpdate = useCallback(() => {
    setIsClosing(false);
    setPanel({ kind: 'update' });
  }, []);
  const openEditor = useCallback((canvasId: CanvasId, isNew: boolean) => {
    setIsClosing(false);
    setPanel({ kind: 'editor', canvasId, isNew });
  }, []);
  return {
    panel,
    isClosing,
    toggleList,
    toggleUpdate,
    openUpdate,
    openEditor,
    close,
    closeNow,
    handleExited: closeNow,
  };
}

/** 画出浮岛上开着的面板：画布的从画布按钮那里弹出，软件更新的从更新按钮那里弹出。 */
export function IslandPanelView(props: {
  readonly panels: IslandPanels;
  readonly barRef: RefObject<HTMLElement | null>;
  readonly canvasButtonRef: RefObject<HTMLElement | null>;
  readonly updateButtonRef: RefObject<HTMLElement | null>;
  readonly update: IslandUpdate;
  readonly edge: IslandEdge;
}): ReactNode {
  const { panels, barRef, canvasButtonRef, updateButtonRef, edge } = props;
  const { panel } = panels;
  if (panel === null) {
    return null;
  }
  const openerRef = panel.kind === 'update' ? updateButtonRef : canvasButtonRef;
  // 弹出时才去拿浮岛和按钮：面板打开的那一刻它们一定已经画出来了
  const place: PlaceMenu = (popup) =>
    placeFromIsland(barRef.current, openerRef.current, edge)(popup);
  if (panel.kind === 'update') {
    const { entry, view, install } = props.update;
    if (entry === undefined) {
      return null;
    }
    return (
      <UpdatePanel
        entry={entry}
        state={view.state}
        install={install}
        edge={edge}
        place={place}
        openerRef={updateButtonRef}
        isClosing={panels.isClosing}
        onClose={panels.close}
        onExited={panels.handleExited}
      />
    );
  }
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
