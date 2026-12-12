import {
  hasCardLinks,
  linksOfCard,
  type CanvasState,
  type CardState,
  type JumpLink,
} from '@openatelier/client-core';
import { formatMessage, type DisplayText } from '@openatelier/sdk';
import { currentTabState, readTabDisplay } from '../component-host/tab-display.ts';
import type { messages } from '../messages.ts';
import type { ConfirmRequest } from '../overlay/overlay-store.ts';
import { linkColor } from './link-colors.ts';
import { cardTitle, kindTitle, opensLookupOf, tabOf } from './link-display.ts';
import type { CanvasRuntime } from '../canvas/canvas-runtime.ts';

/** 算关卡确认要用的东西。 */
export interface LinkedCloseInput {
  readonly runtime: CanvasRuntime;
  readonly state: CanvasState;
  readonly card: CardState;
  readonly text: ReturnType<typeof messages.pick>;
  readonly display: (text: DisplayText) => string;
  /** 卡里有未保存改动的页签的标题：跟联动一起在同一个框里说。 */
  readonly dirtyTitles: readonly string[];
}

function rowsOf(input: LinkedCloseInput, links: readonly JumpLink[], isOutgoing: boolean) {
  const { runtime, state, text, display } = input;
  return links.map((link) => {
    const sourceTab = tabOf(state, link.fromTabId);
    const kinds = link.kinds
      .map((kind) => display(kindTitle(runtime, sourceTab, kind)))
      .join(text.listSeparator);
    const tab =
      sourceTab === undefined
        ? ''
        : display(readTabDisplay(runtime, sourceTab, currentTabState(runtime, sourceTab)).title);
    const target = state.cards.find((card) => card.id === link.toCardId);
    const targetTitle = target === undefined ? '' : display(cardTitle(runtime, target));
    const row = isOutgoing
      ? formatMessage(text.linkRowOut, { tab, kinds, card: targetTitle })
      : formatMessage(text.linkRowIn, { tab, kinds });
    return { text: row, color: linkColor(link.colorSlot) };
  });
}

function notesOf(input: LinkedCloseInput, links: ReturnType<typeof linksOfCard>): string[] {
  const { text } = input;
  const incomingTargets = links.incoming.flatMap((link) => link.targets);
  const notes: string[] = [];
  if (links.outgoing.length > 0) {
    notes.push(text.noteOutgoing);
  }
  if (incomingTargets.includes('bound')) {
    notes.push(text.noteIncomingBound);
  }
  if (incomingTargets.includes('existing')) {
    notes.push(text.noteIncomingExisting);
  }
  if (input.dirtyTitles.length > 0) {
    notes.push(
      formatMessage(text.confirmCloseBody, { titles: input.dirtyTitles.join(text.listSeparator) }),
    );
  }
  return notes;
}

/**
 * 关一张跟别的卡有联动的卡之前要问的话：它关联着谁、被谁关联、关掉以后会怎样（需求 0003）。
 * 没有联动时返回 `undefined`，照常关（有未保存的页签另外确认）。
 */
export function linkedCloseRequest(
  input: LinkedCloseInput,
): Omit<ConfirmRequest, 'onConfirm'> | undefined {
  const { runtime, state, card, text, display } = input;
  const links = linksOfCard(state, card.id, opensLookupOf(runtime));
  if (!hasCardLinks(links)) {
    return undefined;
  }
  const sections = [
    { heading: text.linksOutgoing, rows: rowsOf(input, links.outgoing, true) },
    { heading: text.linksIncoming, rows: rowsOf(input, links.incoming, false) },
  ].filter((section) => section.rows.length > 0);
  return {
    title: formatMessage(text.closeLinkedTitle, {
      title: display(cardTitle(runtime, card)),
    }),
    body: text.closeLinkedBody,
    sections,
    notes: notesOf(input, links),
    confirmLabel: text.closeAnyway,
    isDanger: true,
  };
}
