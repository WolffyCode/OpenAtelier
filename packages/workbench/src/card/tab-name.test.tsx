import '@openatelier/ui/theme.css';
import { tabIdSchema, type ContentTabState, type TabDisplay } from '@openatelier/client-core';
import type { ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderInWorkbench } from '../testing.tsx';
import { useUiStore, type UiState } from '../ui-store.ts';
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
  icon: 'sticky-note',
  isDirty: false,
};
const ALIASED: TabDisplay = { ...PLAIN, title: '周报', alias: '周报' };
const nameField = page.getByRole('textbox', { name: '页签的名字' });
const PLAIN_BUTTON = 'button';
const ELSEWHERE = '别处';

function fakeActions() {
  const renameTab = vi.fn<CardActions['renameTab']>();
  const actions: CardActions = {
    closeTab: vi.fn<CardActions['closeTab']>(),
    closeCard: vi.fn<CardActions['closeCard']>(),
    closeOtherTabs: vi.fn<CardActions['closeOtherTabs']>(),
    setCardStatus: vi.fn<CardActions['setCardStatus']>(),
    toggleMaximize: vi.fn<CardActions['toggleMaximize']>(),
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
function StoreProbe(props: { readonly onStore: (store: StoreApi<UiState>) => void }): ReactNode {
  props.onStore(useUiStore());
  return null;
}

async function renderName(tabDisplay: TabDisplay) {
  const { actions, renameTab } = fakeActions();
  let uiStore: StoreApi<UiState> | undefined;
  const rendered = await renderInWorkbench(
    <>
      <StoreProbe
        onStore={(store) => {
          uiStore = store;
        }}
      />
      <TabName tab={TAB} tabDisplay={tabDisplay} actions={actions} />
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

async function startRenaming(tabDisplay: TabDisplay) {
  const rendered = await renderName(tabDisplay);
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

  test('输入法选字时的 ↩ 不算保存', async () => {
    const { renameTab } = await startRenaming(PLAIN);
    nameField
      .element()
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
      );
    expect(renameTab).not.toHaveBeenCalled();
    await expect.element(nameField).toHaveFocus();
  });
});
