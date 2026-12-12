import { notificationsContract } from '@openatelier/sdk';
import { useText, overlaysContract } from '@openatelier/ui';
import { useCallback, type MouseEvent } from 'react';
import { canvasMessages } from './canvas-messages.ts';
import { isInsideCard } from '../drag/card-element.ts';
import { arrangeMenuEntries, useArrangeCards } from './arrange-cards.ts';
import { areaOriginOf, useCanvasEnvironment, worldAtClient } from './canvas-environment.ts';
import { useCanvasRuntime } from './canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';

const ICON_PLUS = 'plus';
const NEW_CARD_ENTRY_ID = 'new-card';

/** 右键画布空白处：「新增卡片」（在右键点的地方新建一张空白卡片），下面是一键整理那三种（需求 0194）。 */
export function useNewCardMenu(): (event: MouseEvent<HTMLElement>) => void {
  const runtime = useCanvasRuntime();
  const environment = useCanvasEnvironment();
  const text = useText(canvasMessages);
  const { openMenu } = useShellService(overlaysContract);
  const { reportFailure } = useShellService(notificationsContract);
  const arrangeCards = useArrangeCards();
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
          ...arrangeMenuEntries(arrangeCards, text),
        ],
      });
    },
    [runtime, environment, text, openMenu, reportFailure, arrangeCards],
  );
}
