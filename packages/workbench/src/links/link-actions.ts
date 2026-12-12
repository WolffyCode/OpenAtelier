import { notificationsContract } from '@openatelier/sdk';
import {
  jumpFeaturesOf,
  rulesForChoice,
  rulesForDismissingAutoChange,
  rulesForSameCard,
  type CanvasState,
  type JumpFeature,
  type JumpRuleChanges,
  type OpensLookup,
} from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { useMemo } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { revealCard } from '../canvas/reveal-card.ts';
import { isSameFeature } from './link-choice.ts';
import { opensLookupOf } from './link-display.ts';
import { useLinks } from './link-store.ts';
import { useShellService } from '../shell-service.ts';
import { useTabDisplaySources } from '../card/tab-display.ts';

/** 联动面板里的操作：改规则都是画布模型的一条 `setJumpRules` 命令，一次可以改到几个页签（需求 0150）。 */
export interface LinkActions {
  /** 选「每次新增」。 */
  readonly chooseNew: (row: JumpFeature) => void;
  /** 选「新增后固定」：在一组里就退出来单独一组。 */
  readonly chooseAlone: (row: JumpFeature) => void;
  /** 自动改成「新增后固定」的黄字点「知道了」：只去掉标记，组和固定住的卡都不动。 */
  readonly dismissAutoChange: (row: JumpFeature) => void;
  /** 「新增后跟别的一起固定」的多选清单里勾上或去掉 `mate`：它可以在画布上任何一个页签里。 */
  readonly toggleMate: (row: JumpFeature, mate: JumpFeature) => void;
  /** 「选择已有」：在画布上点了这张卡。 */
  readonly pickCard: (row: JumpFeature, cardId: CardId) => void;
  /** 恢复默认：只清这个页签自己改过的规则，固定住的卡不动。 */
  readonly resetRules: (tabId: TabId) => void;
  /** 在画布上找到这张卡：滚过去，闪一下。 */
  readonly locateCard: (cardId: CardId) => void;
}

// 这个功能现在同组的还有谁（跨页签）
function matesNowOf(
  state: CanvasState,
  opensOf: OpensLookup,
  row: JumpFeature,
): readonly JumpFeature[] {
  return jumpFeaturesOf(state, opensOf).find((each) => isSameFeature(each, row))?.mates ?? [];
}

/** 联动面板里的操作；失败时提示「操作没成功」。 */
export function useLinkActions(): LinkActions {
  const sources = useTabDisplaySources();
  const environment = useCanvasEnvironment();
  const { reportFailure } = useShellService(notificationsContract);
  const flashCard = useLinks((state) => state.flashCard);
  const markJustSet = useLinks((state) => state.markJustSet);
  const holdTogether = useLinks((state) => state.holdTogether);
  return useMemo(() => {
    const { canvas } = environment;
    const opensOf = opensLookupOf(sources);
    // 改成功了（算得出来、发出去了）返回 true，调用方据此决定界面怎么跟；算不出来时提示并返回 false
    const save = (row: JumpFeature, edit: (state: CanvasState) => JumpRuleChanges): boolean => {
      try {
        const rules = edit(canvas.getState());
        canvas.dispatch('setJumpRules', { rules }).catch(reportFailure);
        markJustSet(row);
        return true;
      } catch (error) {
        reportFailure(error);
        return false;
      }
    };
    const choose = (row: JumpFeature, target: 'new' | 'bound'): boolean =>
      save(row, (state) =>
        rulesForChoice(state, opensOf, { tabId: row.tabId, kind: row.kind, target }),
      );
    return {
      chooseNew: (row) => choose(row, 'new'),
      chooseAlone: (row) => choose(row, 'bound'),
      dismissAutoChange: (row) =>
        save(row, (state) => rulesForDismissingAutoChange(state, opensOf, row)),
      toggleMate: (row, mate) => {
        const mates = matesNowOf(canvas.getState(), opensOf, row);
        const isChecked = mates.some((each) => isSameFeature(each, mate));
        const isSaved = save(row, (state) =>
          rulesForSameCard(state, opensOf, { feature: row, mate, isTogether: !isChecked }),
        );
        // 去掉了最后一个勾：规则退回单独一组，面板上还停在「一起固定」，等用户再勾
        const isGroupEmptied = isSaved && isChecked && mates.length === 1;
        holdTogether(isGroupEmptied ? row : null);
      },
      pickCard: (row, cardId) =>
        save(row, (state) =>
          rulesForChoice(state, opensOf, { ...row, target: 'existing', cardId }),
        ),
      resetRules: (tabId) => {
        canvas.dispatch('setJumpRules', { rules: { [tabId]: {} } }).catch(reportFailure);
      },
      locateCard: (cardId) => {
        const card = canvas.getState().cards.find((each) => each.id === cardId);
        if (card !== undefined) {
          revealCard(environment, card);
          flashCard(cardId);
        }
      },
    };
  }, [sources, environment, reportFailure, flashCard, markJustSet, holdTogether]);
}
