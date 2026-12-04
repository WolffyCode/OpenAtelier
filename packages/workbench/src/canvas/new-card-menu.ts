import type { GridCell } from '@openatelier/client-core';
import { useText } from '@openatelier/ui';
import { useCallback, type MouseEvent } from 'react';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { isInsideCard } from '../drag/card-element.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import { cellAtPoint } from './grid-geometry.ts';

// 新卡的左上角落在右键点的那一格；画布还没挂好时不给格子，让它在当前这一屏里找空位
function cellUnderPointer(
  event: MouseEvent<HTMLElement>,
  environment: CanvasEnvironment,
): GridCell | undefined {
  const viewport = environment.viewportRef.current;
  if (viewport === null) {
    return undefined;
  }
  const bounds = viewport.getBoundingClientRect();
  return cellAtPoint(
    event.clientX - bounds.left + viewport.scrollLeft,
    event.clientY - bounds.top,
    environment.metrics,
  );
}

const ICON_PLUS = 'plus';
const NEW_CARD_ENTRY_ID = 'new-card';

/** 右键画布空白处：菜单里只有「新增卡片」，点了在右键点的地方新建一张空白卡片。 */
export function useNewCardMenu(): (event: MouseEvent<HTMLElement>) => void {
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const text = useText(messages);
  const openMenu = useUi((state) => state.openMenu);
  const reportFailure = useReportFailure();
  return useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (isInsideCard(event.target)) {
        return;
      }
      event.preventDefault();
      const at = cellUnderPointer(event, environment);
      const createBlankCard = (): void => {
        const viewCol = environment.currentViewCol();
        runtime
          .createBlankCard({ canvasId: environment.canvasId, at, viewCol })
          .catch(reportFailure);
      };
      openMenu({
        anchor: { x: event.clientX, y: event.clientY },
        label: text.newCard,
        entries: [
          {
            kind: 'item',
            id: NEW_CARD_ENTRY_ID,
            label: text.newCard,
            icon: ICON_PLUS,
            onSelect: createBlankCard,
          },
        ],
      });
    },
    [runtime, environment, text, openMenu, reportFailure],
  );
}
