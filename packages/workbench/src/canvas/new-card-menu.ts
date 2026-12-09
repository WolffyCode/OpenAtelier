import { useText } from '@openatelier/ui';
import { useCallback, type MouseEvent } from 'react';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { isInsideCard } from '../drag/card-element.ts';
import { areaOriginOf, useCanvasEnvironment, worldAtClient } from './canvas-environment.ts';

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
      // 新卡的左上角落在右键点的地方（世界坐标）；那里被占了由画布模型在附近找空位
      const at = worldAtClient(environment, areaOriginOf(environment), {
        x: event.clientX,
        y: event.clientY,
      });
      const createBlankCard = (): void => {
        runtime.createBlankCard({ canvasId: environment.canvasId, at }).catch(reportFailure);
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
