import {
  rulesForChoice,
  rulesForSameCard,
  type ContentTabState,
  type JumpRules,
} from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { useMemo } from 'react';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useReportFailure } from '../command-feedback.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useLinks, type LinkRow } from './link-store.ts';
import { scrollCardIntoView } from '../canvas/reveal-card.ts';

/** 联动设置里的操作：改规则都是画布模型的一条 `setJumpRules` 命令。 */
export interface LinkActions {
  /** 改成每次新增或新增后固定。 */
  readonly chooseTarget: (row: LinkRow, target: 'new' | 'bound') => void;
  /** 「选择已有」：在画布上点了这张卡。 */
  readonly pickCard: (row: LinkRow, cardId: CardId) => void;
  /** 「同一张」多选里勾上或去掉一种。 */
  readonly toggleSameCard: (row: LinkRow, mate: string) => void;
  /** 恢复出厂默认：只清这个页签自己改过的规则，固定住的卡不动。 */
  readonly resetRules: (tabId: TabId) => void;
  /** 在画布上找到这张卡：滚过去，闪一下。 */
  readonly locateCard: (cardId: CardId) => void;
}

function contentTabOf(environment: CanvasEnvironment, tabId: TabId): ContentTabState {
  const tab = environment.canvas
    .getState()
    .cards.flatMap((card) => card.tabs)
    .find((each) => each.id === tabId);
  if (tab?.kind !== 'content') {
    throw new Error(`画布上没有内容页签 ${tabId}`);
  }
  return tab;
}

/** 联动设置里的操作；失败时提示「操作没成功」。 */
export function useLinkActions(): LinkActions {
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const reportFailure = useReportFailure();
  const flashCard = useLinks((state) => state.flashCard);
  return useMemo(() => {
    const { canvas } = environment;
    const save = (tabId: TabId, edit: (tab: ContentTabState) => JumpRules): void => {
      try {
        const tab = contentTabOf(environment, tabId);
        canvas.dispatch('setJumpRules', { tabId, jump: edit(tab) }).catch(reportFailure);
      } catch (error) {
        reportFailure(error);
      }
    };
    const opensOf = (tab: ContentTabState) => runtime.components.get(tab.component)?.opens ?? {};
    const liveCardIds = () => new Set(canvas.getState().cards.map((card) => card.id));
    return {
      chooseTarget: ({ tabId, kind }, target) =>
        save(tabId, (tab) => rulesForChoice(tab, opensOf(tab), { kind, target })),
      pickCard: ({ tabId, kind }, cardId) =>
        save(tabId, (tab) =>
          rulesForChoice(tab, opensOf(tab), { kind, target: 'existing', cardId }),
        ),
      toggleSameCard: ({ tabId, kind }, mate) =>
        save(tabId, (tab) =>
          rulesForSameCard(tab, opensOf(tab), { kind, mate, liveCardIds: liveCardIds() }),
        ),
      resetRules: (tabId) => save(tabId, () => ({})),
      locateCard: (cardId) => {
        const card = canvas.getState().cards.find((each) => each.id === cardId);
        if (card !== undefined) {
          scrollCardIntoView(environment, card);
          flashCard(cardId);
        }
      },
    };
  }, [runtime, environment, reportFailure, flashCard]);
}
