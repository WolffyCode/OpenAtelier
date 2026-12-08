import { rulesForChoice, type ContentTabState, type JumpRules } from '@openatelier/client-core';
import type { CardId, OpensDeclaration, TabId } from '@openatelier/sdk';
import { useMemo } from 'react';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { scrollCardIntoView } from '../canvas/reveal-card.ts';
import { useReportFailure } from '../command-feedback.ts';
import { useWorkbench } from '../workbench-context.ts';
import { matesOf, rulesForAlone, rulesForMate } from './link-choice.ts';
import { useLinks, type LinkRow } from './link-store.ts';

/** 联动面板里的操作：改规则都是画布模型的一条 `setJumpRules` 命令。 */
export interface LinkActions {
  /** 选「每次新增」。 */
  readonly chooseNew: (row: LinkRow) => void;
  /** 选「新增后固定」：在一组里就退出来单独一组。 */
  readonly chooseAlone: (row: LinkRow) => void;
  /** 「新增后跟别的一起固定」的多选清单里勾上或去掉 `mate`。 */
  readonly toggleMate: (row: LinkRow, mate: string) => void;
  /** 「选择已有」：在画布上点了这张卡。 */
  readonly pickCard: (row: LinkRow, cardId: CardId) => void;
  /** 恢复默认：只清这个页签自己改过的规则，固定住的卡不动。 */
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

type RuleEdit = (tab: ContentTabState, opens: OpensDeclaration) => JumpRules;

/** 改完的那一套，和算它用的 `opens`。 */
interface Saved {
  readonly jump: JumpRules;
  readonly opens: OpensDeclaration;
}

/** 联动面板里的操作；失败时提示「操作没成功」。 */
export function useLinkActions(): LinkActions {
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const reportFailure = useReportFailure();
  const flashCard = useLinks((state) => state.flashCard);
  const markJustSet = useLinks((state) => state.markJustSet);
  const holdTogether = useLinks((state) => state.holdTogether);
  return useMemo(() => {
    const { canvas } = environment;
    const liveCardIds = () => new Set(canvas.getState().cards.map((card) => card.id));
    // 改完返回新的那一套，调用方据此决定界面怎么跟；失败时提示并返回 undefined
    const save = (row: LinkRow, edit: RuleEdit): Saved | undefined => {
      try {
        const tab = contentTabOf(environment, row.tabId);
        const opens = runtime.components.get(tab.component)?.opens ?? {};
        const jump = edit(tab, opens);
        canvas.dispatch('setJumpRules', { tabId: row.tabId, jump }).catch(reportFailure);
        markJustSet(row);
        return { jump, opens };
      } catch (error) {
        reportFailure(error);
        return undefined;
      }
    };
    return {
      chooseNew: (row) =>
        save(row, (tab, opens) => rulesForChoice(tab, opens, { kind: row.kind, target: 'new' })),
      chooseAlone: (row) =>
        save(row, (tab, opens) =>
          rulesForAlone(tab, opens, { kind: row.kind, liveCardIds: liveCardIds() }),
        ),
      toggleMate: (row, mate) => {
        const saved = save(row, (tab, opens) =>
          rulesForMate(tab, opens, { kind: row.kind, mate, liveCardIds: liveCardIds() }),
        );
        // 去掉了最后一个勾：规则退回单独一组，面板上还停在「一起固定」，等用户再勾
        const isGroupEmpty =
          saved !== undefined && matesOf({ jump: saved.jump }, saved.opens, row.kind).length === 0;
        holdTogether(isGroupEmpty ? row : null);
      },
      pickCard: (row, cardId) =>
        save(row, (tab, opens) =>
          rulesForChoice(tab, opens, { kind: row.kind, target: 'existing', cardId }),
        ),
      resetRules: (tabId) => {
        canvas.dispatch('setJumpRules', { tabId, jump: {} }).catch(reportFailure);
      },
      locateCard: (cardId) => {
        const card = canvas.getState().cards.find((each) => each.id === cardId);
        if (card !== undefined) {
          scrollCardIntoView(environment, card);
          flashCard(cardId);
        }
      },
    };
  }, [runtime, environment, reportFailure, flashCard, markJustSet, holdTogether]);
}
