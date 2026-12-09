import type { TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { closeCard, reopenClosed } from '../models/canvas-commands.ts';
import { cardPixelSize, rectsOverlap } from '../layout/world.ts';
import { requireCard, type CanvasState, type JumpRule } from '../models/canvas-state.ts';
import { openFromTab, type OpenFromTabInput } from './open-delivery.ts';
import { canvasOf, cardId, tabId, tabNamed, TEST_VIEW, TEXT, VIEWER, WEB } from './testing.ts';

const COMPANION: JumpRule = { target: 'bound', group: 'companion' };
const NEW_CARD_SIZE = { w: 6, h: 6 };

interface OpenSpec {
  readonly kind?: string;
  readonly factory?: JumpRule;
  readonly title: string;
  readonly showing?: readonly TabId[];
  readonly placement?: OpenFromTabInput['placement'];
}

function openInput(spec: OpenSpec): OpenFromTabInput {
  return {
    sourceTabId: tabId('links'),
    kind: spec.kind ?? TEXT,
    factory: spec.factory ?? COMPANION,
    tab: { kind: 'content', component: VIEWER, params: { title: spec.title } },
    size: NEW_CARD_SIZE,
    showingTabIds: spec.showing ?? [],
    placement: spec.placement,
    view: TEST_VIEW,
  };
}

function titlesIn(state: CanvasState, card: ReturnType<typeof cardId>): unknown[] {
  return requireCard(state, card).tabs.map((tab) => (tab.kind === 'content' ? tab.params : null));
}

const LINKS_ONLY = canvasOf([{ name: 'links', x: 0 }]);

describe('新增后固定', () => {
  test('第一次新开一张卡并固定住，之后同组的都进这张，各占一个页签', () => {
    const first = openFromTab(LINKS_ONLY, openInput({ title: 'a.md' }));
    expect(first.output).toMatchObject({ status: 'opened', isNewCard: true, isFallback: false });
    const { cardId: boundCard } = first.output;
    expect(first.state.groupCards).toEqual({ companion: boundCard });

    const second = openFromTab(first.state, openInput({ kind: WEB, title: 'b.html' }));
    expect(second.output).toMatchObject({ status: 'opened', cardId: boundCard, isNewCard: false });
    expect(titlesIn(second.state, boundCard)).toEqual([{ title: 'a.md' }, { title: 'b.html' }]);
    expect(requireCard(second.state, boundCard).activeTabId).toBe(second.output.tabId);
  });

  test('目标卡里已经开着同一个东西：切过去，不重复开', () => {
    const first = openFromTab(LINKS_ONLY, openInput({ title: 'a.md' }));
    const other = openFromTab(first.state, openInput({ title: 'b.md' }));
    const again = openFromTab(
      other.state,
      openInput({ title: 'a.md', showing: [first.output.tabId] }),
    );
    expect(again.output).toMatchObject({ status: 'focused', tabId: first.output.tabId });
    expect(requireCard(again.state, first.output.cardId).tabs).toHaveLength(2);
    expect(requireCard(again.state, first.output.cardId).activeTabId).toBe(first.output.tabId);
  });

  test('固定住的卡被关掉了：下次打开新开一张，重新固定', () => {
    const first = openFromTab(LINKS_ONLY, openInput({ title: 'a.md' }));
    const closed = closeCard(first.state, first.output.cardId);
    const reopened = openFromTab(closed, openInput({ title: 'a.md' }));
    expect(reopened.output.isNewCard).toBe(true);
    expect(reopened.output.cardId).not.toBe(first.output.cardId);
    expect(reopened.state.groupCards).toEqual({ companion: reopened.output.cardId });
  });

  test('新开的卡在眼前这一屏找空位，大小按格子换成像素，不跟别的卡重叠', () => {
    const { state, output } = openFromTab(LINKS_ONLY, openInput({ title: 'a.md' }));
    const opened = requireCard(state, output.cardId);
    const links = requireCard(state, cardId('links'));
    const { viewport } = TEST_VIEW;
    expect(opened.rect).toMatchObject(cardPixelSize(NEW_CARD_SIZE, TEST_VIEW.cell));
    expect(opened.rect.x + opened.rect.w).toBeLessThanOrEqual(viewport.x + viewport.w);
    expect(rectsOverlap(opened.rect, links.rect)).toBe(false);
  });

  test('组固定的卡正好是发起页签自己所在的卡（需求 0150）：新开一张，整组改固定到新卡', () => {
    const state = canvasOf(
      [
        { name: 'links', x: 0 },
        { name: 'other', x: 500 },
      ],
      { companion: 'links' },
    );
    const opened = openFromTab(state, openInput({ title: 'a.md' }));
    expect(opened.output).toMatchObject({ status: 'opened', isNewCard: true });
    expect(opened.output.cardId).not.toBe(cardId('links'));
    expect(opened.state.groupCards).toEqual({ companion: opened.output.cardId });
    // 组里别的成员（在别的卡上）以后也开进新卡
    const fromOther = openFromTab(opened.state, {
      ...openInput({ title: 'b.md' }),
      sourceTabId: tabId('other'),
    });
    expect(fromOther.output).toMatchObject({ cardId: opened.output.cardId, isNewCard: false });
  });

  test('有卡临时放大着、目标是别的卡：还原放大', () => {
    const maximized = { ...LINKS_ONLY, maximizedCardId: cardId('links') };
    const { state } = openFromTab(maximized, openInput({ title: 'a.md' }));
    expect(state.maximizedCardId).toBeNull();
  });
});

describe('每次新增', () => {
  const everyTime: JumpRule = { target: 'new' };

  test('每次都新开一张卡，不记固定目标', () => {
    const first = openFromTab(LINKS_ONLY, openInput({ title: 'a', factory: everyTime }));
    const second = openFromTab(first.state, openInput({ title: 'b', factory: everyTime }));
    expect(second.output.isNewCard).toBe(true);
    expect(second.output.cardId).not.toBe(first.output.cardId);
    expect(second.state.cards).toHaveLength(3);
    expect(second.state.groupCards).toEqual({});
  });

  test('点的东西画布上已经开着（不管在哪张卡）：切过去，不再开一张', () => {
    const state = canvasOf([
      { name: 'links', x: 0 },
      { name: 'shown', x: 400, tabs: [{ name: 'other' }, { name: 'a', component: VIEWER }] },
    ]);
    const { state: next, output } = openFromTab(
      state,
      openInput({ title: 'a', factory: everyTime, showing: [tabId('a')] }),
    );
    expect(output).toMatchObject({ status: 'focused', cardId: cardId('shown'), tabId: tabId('a') });
    expect(next.cards).toHaveLength(2);
    expect(requireCard(next, cardId('shown')).activeTabId).toBe(tabId('a'));
  });
});

describe('选择已有', () => {
  test('开进指定的那张卡；可以是自己所在的这张', () => {
    const state = canvasOf([
      {
        name: 'links',
        x: 0,
        tabs: [{ name: 'links', jump: { [TEXT]: { target: 'existing', card: 'note' } } }],
      },
      { name: 'note', x: 400 },
    ]);
    const { output } = openFromTab(state, openInput({ title: 'a' }));
    expect(output).toMatchObject({ status: 'opened', cardId: cardId('note'), isNewCard: false });

    const own = canvasOf([
      {
        name: 'links',
        x: 0,
        tabs: [{ name: 'links', jump: { [TEXT]: { target: 'existing', card: 'links' } } }],
      },
    ]);
    const { state: next, output: ownOutput } = openFromTab(own, openInput({ title: 'a' }));
    expect(ownOutput.cardId).toBe(cardId('links'));
    expect(requireCard(next, cardId('links')).tabs).toHaveLength(2);
  });

  test('指定的卡关掉又用 ⇧⌘T 开回来：规则照旧指着它，接着开进这张卡（需求 0198）', () => {
    const state = canvasOf([
      {
        name: 'links',
        x: 0,
        tabs: [{ name: 'links', jump: { [TEXT]: { target: 'existing', card: 'note' } } }],
      },
      { name: 'note', x: 400 },
    ]);
    const { state: reopened } = reopenClosed(closeCard(state, cardId('note')));
    const { output } = openFromTab(reopened, openInput({ title: 'a' }));
    expect(output).toMatchObject({
      status: 'opened',
      cardId: cardId('note'),
      isNewCard: false,
      isFallback: false,
    });
    expect(tabNamed(reopened, 'links').jump?.[TEXT]).toEqual({
      target: 'existing',
      cardId: cardId('note'),
    });
  });

  test('指定的卡不在了：改成「新增后固定」单独一组并标自动改的，再新开一张固定住', () => {
    const state = canvasOf([
      {
        name: 'links',
        x: 0,
        tabs: [{ name: 'links', jump: { [TEXT]: { target: 'existing', card: 'gone' } } }],
      },
    ]);
    const { state: next, output } = openFromTab(state, openInput({ title: 'a' }));
    expect(output).toMatchObject({ status: 'opened', isNewCard: true, isFallback: true });
    const rule = tabNamed(next, 'links').jump?.[TEXT];
    expect(rule).toMatchObject({ target: 'bound', autoChanged: true });
    const group = rule?.target === 'bound' ? rule.group : '';
    expect(group).toMatch(/^group_/);
    expect(next.groupCards).toEqual({ [group]: output.cardId });

    const again = openFromTab(next, openInput({ title: 'b' }));
    expect(again.output).toMatchObject({ cardId: output.cardId, isFallback: false });
  });
});

describe('在新卡片中打开（需求 0026）', () => {
  test('固定住了目标卡、东西也已经开着，照样新开一张；固定的目标卡不变', () => {
    const first = openFromTab(LINKS_ONLY, openInput({ title: 'a.md' }));
    const forced = openFromTab(
      first.state,
      openInput({ title: 'a.md', showing: [first.output.tabId], placement: 'new-card' }),
    );
    expect(forced.output).toMatchObject({ status: 'opened', isNewCard: true, isFallback: false });
    expect(forced.output.cardId).not.toBe(first.output.cardId);
    expect(titlesIn(forced.state, forced.output.cardId)).toEqual([{ title: 'a.md' }]);
    expect(forced.state.groupCards).toEqual({ companion: first.output.cardId });
  });

  test('规则指定的卡不在了也不改规则：这一次不看规则', () => {
    const state = canvasOf([
      {
        name: 'links',
        x: 0,
        tabs: [{ name: 'links', jump: { [TEXT]: { target: 'existing', card: 'gone' } } }],
      },
    ]);
    const { state: next, output } = openFromTab(
      state,
      openInput({ title: 'a', placement: 'new-card' }),
    );
    expect(output).toMatchObject({ isNewCard: true, isFallback: false });
    expect(tabNamed(next, 'links').jump?.[TEXT]).toEqual({
      target: 'existing',
      cardId: cardId('gone'),
    });
  });
});

test('发起的页签不在画布上时报错，在新卡片中打开也一样', () => {
  const state = canvasOf([{ name: 'note', x: 0 }]);
  expect(() => openFromTab(state, openInput({ title: 'a' }))).toThrow('画布上没有页签');
  expect(() => openFromTab(state, openInput({ title: 'a', placement: 'new-card' }))).toThrow(
    '画布上没有页签',
  );
});
