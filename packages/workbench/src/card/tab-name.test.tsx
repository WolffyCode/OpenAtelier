import type { TabDisplay } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import { tabIdSchema, type ContentTabState } from '@openatelier/client-core';
import type { ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderInWorkbench } from '../testing.tsx';
import { useCanvasUiStore, type CanvasUiState } from '../canvas/canvas-ui-store.ts';
import type { CardActions } from './card-actions.ts';
import { TabName } from './tab-name.tsx';

const TAB: ContentTabState = {
  id: tabIdSchema.parse('tab_week'),
  kind: 'content',
  component: 'openatelier.test/note',
  params: {},
};
const ORIGINAL = '整理本周进度';
const PLAIN: TabDisplay = {
  title: ORIGINAL,
  originalTitle: ORIGINAL,
  alias: null,
  icon: 'note',
  isDirty: false,
};
const ALIASED: TabDisplay = { ...PLAIN, title: '周报', alias: '周报' };
const nameField = page.getByRole('textbox', { name: '页签的名字' });
const PLAIN_BUTTON = 'button';
const ELSEWHERE = '别处';
const TAB_ROLE = 'tab';
const TAB_LABEL = '这个页签';
const tabElement = page.getByRole('tab', { name: TAB_LABEL });
const CARD_ROLE = 'group';
const CARD_LABEL = '这张卡';
const SOLE_CARD_ID = 'card_sole';
const cardElement = page.getByRole('group', { name: CARD_LABEL });

function fakeActions() {
  const renameTab = vi.fn<CardActions['renameTab']>();
  const actions: CardActions = {
    closeTab: vi.fn<CardActions['closeTab']>(),
    closeCard: vi.fn<CardActions['closeCard']>(),
    closeOtherTabs: vi.fn<CardActions['closeOtherTabs']>(),
    toggleMaximize: vi.fn<CardActions['toggleMaximize']>(),
    select: vi.fn<CardActions['select']>(),
    activateTab: vi.fn<CardActions['activateTab']>(),
    addBlankTab: vi.fn<CardActions['addBlankTab']>(),
    fillBlankTab: vi.fn<CardActions['fillBlankTab']>(),
    startRenamingTab: vi.fn<CardActions['startRenamingTab']>(),
    renameTab,
    run: vi.fn<CardActions['run']>(),
  };
  return { actions, renameTab };
}

// 拿到这次渲染用的界面临时状态，好从外面开始改名（菜单项归联动那边）
function StoreProbe(props: {
  readonly onStore: (store: StoreApi<CanvasUiState>) => void;
}): ReactNode {
  props.onStore(useCanvasUiStore());
  return null;
}

/** 改完名焦点要回去的地方：页签条上的页签，或者卡里只有一个页签时的这张卡。 */
type NameHome = 'tab' | 'card';

function HomeOf(props: { readonly home: NameHome; readonly children: ReactNode }): ReactNode {
  if (props.home === 'card') {
    return (
      <div role={CARD_ROLE} aria-label={CARD_LABEL} data-card-id={SOLE_CARD_ID} tabIndex={-1}>
        {props.children}
      </div>
    );
  }
  return (
    <div role={TAB_ROLE} aria-label={TAB_LABEL} tabIndex={-1}>
      {props.children}
    </div>
  );
}

async function renderName(tabDisplay: TabDisplay, home: NameHome = 'tab') {
  const { actions, renameTab } = fakeActions();
  let uiStore: StoreApi<CanvasUiState> | undefined;
  const rendered = await renderInWorkbench(
    <>
      <StoreProbe
        onStore={(store) => {
          uiStore = store;
        }}
      />
      <HomeOf home={home}>
        <TabName tab={TAB} tabDisplay={tabDisplay} actions={actions} />
      </HomeOf>
      <button type={PLAIN_BUTTON}>{ELSEWHERE}</button>
    </>,
  );
  onTestFinished(async () => {
    await rendered.unmount();
    await rendered.runtime.dispose();
  });
  if (uiStore === undefined) {
    throw new Error('没拿到界面临时状态');
  }
  return { renameTab, uiStore };
}

async function startRenaming(tabDisplay: TabDisplay, home: NameHome = 'tab') {
  const rendered = await renderName(tabDisplay, home);
  rendered.uiStore.getState().startRenaming(TAB.id);
  await expect.element(nameField).toHaveFocus();
  return rendered;
}

describe('页签原地改名（需求 0151）', () => {
  test('不在改名时就是名字；开始改名后换成输入框：填着显示的名字、全选、占位是原名', async () => {
    const { uiStore } = await renderName(ALIASED);
    await expect.element(page.getByText('周报')).toBeVisible();
    await expect.element(nameField).not.toBeInTheDocument();
    uiStore.getState().startRenaming(TAB.id);
    await expect.element(nameField).toHaveFocus();
    await expect.element(nameField).toHaveValue('周报');
    await expect.element(nameField).toHaveAttribute('placeholder', ORIGINAL);
    const input = nameField.element();
    expect(
      input instanceof HTMLInputElement ? [input.selectionStart, input.selectionEnd] : [],
    ).toEqual([0, '周报'.length]);
  });

  test('↩ 存新名字，前后空白去掉，输入框收起', async () => {
    const { renameTab, uiStore } = await startRenaming(PLAIN);
    await userEvent.fill(nameField, '  周报  ');
    await userEvent.keyboard('{Enter}');
    expect(renameTab).toHaveBeenCalledExactlyOnceWith(TAB, '周报');
    expect(uiStore.getState().renamingTabId).toBeNull();
    await expect.element(nameField).not.toBeInTheDocument();
  });

  test('点别处也存', async () => {
    const { renameTab } = await startRenaming(PLAIN);
    await userEvent.fill(nameField, '周报');
    await userEvent.click(page.getByRole('button', { name: ELSEWHERE }));
    expect(renameTab).toHaveBeenCalledExactlyOnceWith(TAB, '周报');
  });

  test('Esc 不改，输入框收起', async () => {
    const { renameTab, uiStore } = await startRenaming(ALIASED);
    await userEvent.fill(nameField, '月报');
    await userEvent.keyboard('{Escape}');
    expect(renameTab).not.toHaveBeenCalled();
    expect(uiStore.getState().renamingTabId).toBeNull();
  });

  test('清空、改成跟原名一样：去掉别名（交 null）', async () => {
    const cleared = await startRenaming(ALIASED);
    await userEvent.fill(nameField, '');
    await userEvent.keyboard('{Enter}');
    expect(cleared.renameTab).toHaveBeenCalledExactlyOnceWith(TAB, null);
  });

  test('跟原名一样：去掉别名', async () => {
    const same = await startRenaming(ALIASED);
    await userEvent.fill(nameField, ORIGINAL);
    await userEvent.keyboard('{Enter}');
    expect(same.renameTab).toHaveBeenCalledExactlyOnceWith(TAB, null);
  });

  test('没改就 ↩：不发命令', async () => {
    const { renameTab } = await startRenaming(ALIASED);
    await userEvent.keyboard('{Enter}');
    expect(renameTab).not.toHaveBeenCalled();
  });

  test('输入法选字时按 ↩ 是选字、不算保存；选完字再按 ↩ 才保存（Chromium 给的事件形状）', async () => {
    const { renameTab } = await startRenaming(PLAIN);
    // 先改了字：选字时的 ↩ 要是当成保存，就会发命令
    await userEvent.fill(nameField, '周报');
    const field = nameField.element();
    // Chromium 里选字的那一下 ↩：keydown 还在组字中（isComposing 为 true），之后才是 compositionend
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    );
    field.dispatchEvent(new CompositionEvent('compositionend', { data: '周报', bubbles: true }));
    expect(renameTab).not.toHaveBeenCalled();
    await expect.element(nameField).toHaveFocus();
    // 选完字再按 ↩：已经不在组字中，这一下才是保存
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: false, bubbles: true }),
    );
    expect(renameTab).toHaveBeenCalledExactlyOnceWith(TAB, '周报');
  });

  test('改名时的 Esc 标成处理过：画布「放大时按 Esc 还原」认这个，放大着的卡不还原（需求 0151 审核）', async () => {
    const { renameTab } = await startRenaming(ALIASED);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    nameField.element().dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    await expect.element(nameField).not.toBeInTheDocument();
    expect(renameTab).not.toHaveBeenCalled();
  });

  test('↩、Esc 改完以后焦点回到页签上；点别处保存时不抢焦点（需求 0151 审核）', async () => {
    const { uiStore } = await startRenaming(PLAIN);
    await userEvent.keyboard('{Enter}');
    await expect.element(tabElement).toHaveFocus();
    uiStore.getState().startRenaming(TAB.id);
    await expect.element(nameField).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(tabElement).toHaveFocus();
    uiStore.getState().startRenaming(TAB.id);
    await expect.element(nameField).toHaveFocus();
    const elsewhere = page.getByRole('button', { name: ELSEWHERE });
    await userEvent.click(elsewhere);
    await expect.element(elsewhere).toHaveFocus();
  });

  test('卡里只有一个页签（标题不能聚焦）：↩ 改完焦点回到这张卡（需求 0151 审核）', async () => {
    await startRenaming(PLAIN, 'card');
    await userEvent.keyboard('{Enter}');
    await expect.element(cardElement).toHaveFocus();
  });

  test('原名超过 60 个字：删掉几个字以后 ↩，截到 60 个字存下来（需求 0151 审核）', async () => {
    const longName = '长'.repeat(80);
    const { renameTab } = await startRenaming({
      ...PLAIN,
      title: longName,
      originalTitle: longName,
    });
    await userEvent.keyboard(`{End}${'{Backspace}'.repeat(10)}{Enter}`);
    expect(renameTab).toHaveBeenCalledExactlyOnceWith(TAB, '长'.repeat(60));
  });
});
