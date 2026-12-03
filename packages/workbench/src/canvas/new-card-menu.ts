import type { GridCell } from '@openatelier/client-core';
import type { CardTypeDefinition, DisplayText } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import { useCallback, type MouseEvent } from 'react';
import { useReportFailure } from '../command-feedback.ts';
import { messages } from '../messages.ts';
import { useCardTypes } from '../runtime-hooks.ts';
import { useUi, type MenuEntry } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import { cellAtPoint } from './grid-geometry.ts';

// 右键点在滚动画布上时，新卡先盖住点的那一格；点在固定区上就只在当前这一屏里找空位
function cellUnderPointer(
  event: MouseEvent<HTMLElement>,
  environment: CanvasEnvironment,
): GridCell | undefined {
  const viewport = environment.viewportRef.current;
  const bounds = viewport?.getBoundingClientRect();
  if (viewport === null || bounds === undefined || event.clientX < bounds.left) {
    return undefined;
  }
  return cellAtPoint(
    event.clientX - bounds.left + viewport.scrollLeft,
    event.clientY - bounds.top,
    environment.metrics,
  );
}

function cardTypeEntries(
  cardTypes: readonly CardTypeDefinition[],
  display: (text: DisplayText) => string,
  create: (cardTypeId: string) => void,
): MenuEntry[] {
  return cardTypes.map((cardType) => ({
    kind: 'item',
    id: cardType.id,
    label: display(cardType.title),
    icon: cardType.icon,
    onSelect: () => create(cardType.id),
  }));
}

/** 右键画布空白处：弹出「新建卡片」，列出已登记的卡片类型；一种都没有时说明没有可用的卡片。 */
export function useNewCardMenu(): (event: MouseEvent<HTMLElement>) => void {
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const cardTypes = useCardTypes();
  const text = useText(messages);
  const display = useDisplayText();
  const openMenu = useUi((state) => state.openMenu);
  const reportFailure = useReportFailure();
  return useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const isOnCard =
        event.target instanceof Element && event.target.closest('[data-card-id]') !== null;
      if (isOnCard) {
        return;
      }
      event.preventDefault();
      const at = cellUnderPointer(event, environment);
      const create = (cardTypeId: string): void => {
        const viewCol = environment.currentViewCol();
        runtime
          .createCardFromType({ canvasId: environment.canvasId, cardTypeId, at, viewCol })
          .catch(reportFailure);
      };
      const items = cardTypeEntries(cardTypes, display, create);
      const empty: MenuEntry = {
        kind: 'item',
        id: 'none',
        label: text.noCardTypes,
        isDisabled: true,
        onSelect: () => undefined,
      };
      openMenu({
        anchor: { x: event.clientX, y: event.clientY },
        label: text.newCardHeading,
        entries: [
          { kind: 'heading', label: text.newCardHeading },
          ...(items.length === 0 ? [empty] : items),
        ],
      });
    },
    [runtime, environment, cardTypes, text, display, openMenu, reportFailure],
  );
}
