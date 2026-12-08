import {
  jumpFeaturesOf,
  rulesForChoice,
  rulesForSameCard,
  type CanvasState,
  type JumpFeatureState,
  type JumpRuleChanges,
} from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { useMemo } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useReportFailure } from '../command-feedback.ts';
import { useWorkbench } from '../workbench-context.ts';
import { opensLookupOf } from './link-display.ts';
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

// 「同一张」多选里 kind 那一行，mate 现在是不是跟它同组
function isTogether(features: readonly JumpFeatureState[], row: LinkRow, mate: string): boolean {
  const feature = features.find((each) => each.tabId === row.tabId && each.kind === row.kind);
  return feature?.mates.some((each) => each.tabId === row.tabId && each.kind === mate) ?? false;
}

/** 联动设置里的操作；失败时提示「操作没成功」。 */
export function useLinkActions(): LinkActions {
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const reportFailure = useReportFailure();
  const flashCard = useLinks((state) => state.flashCard);
  return useMemo(() => {
    const { canvas } = environment;
    const opensOf = opensLookupOf(runtime);
    const save = (edit: (state: CanvasState) => JumpRuleChanges): void => {
      try {
        const rules = edit(canvas.getState());
        canvas.dispatch('setJumpRules', { rules }).catch(reportFailure);
      } catch (error) {
        reportFailure(error);
      }
    };
    return {
      chooseTarget: ({ tabId, kind }, target) =>
        save((state) => rulesForChoice(state, opensOf, { tabId, kind, target })),
      pickCard: ({ tabId, kind }, cardId) =>
        save((state) =>
          rulesForChoice(state, opensOf, { tabId, kind, target: 'existing', cardId }),
        ),
      toggleSameCard: (row, mate) =>
        save((state) =>
          rulesForSameCard(state, opensOf, {
            feature: { tabId: row.tabId, kind: row.kind },
            mate: { tabId: row.tabId, kind: mate },
            isTogether: !isTogether(jumpFeaturesOf(state, opensOf), row, mate),
          }),
        ),
      resetRules: (tabId) => save(() => ({ [tabId]: {} })),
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
