import { expect, test, type Page } from '@playwright/test';
import { CARDS, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { counterState, EDITING, StoragePage, storedTabState } from './storage-page.ts';

test.use({ locale: 'zh-CN' });

const OTHER_TAB_EDITING = '画布正在另一个标签页里编辑，这里看到的可能不是最新的';
const OTHER_TAB: Parameters<StoragePage['expectStatus']>[0] = {
  mode: 'read-only',
  reason: 'other-tab',
};
const READ_ONLY_ERROR = /只读/;
// 一直失败：用例里不会用完
const ALWAYS = 1000;

/** 第一个标签页摆一张计数器、数到 1 并写进去；再在同一个浏览器上下文里开第二个标签页。 */
async function openTwoTabs(page: Page) {
  const first = new StoragePage(page);
  await first.open();
  const counter = await first.placeCard(CARDS.counter, { col: 0, row: 0, w: 8, h: 6 });
  await first.dispatchTab(counter.tabId, 'increment', {});
  await first.settle();
  const second = await first.openAnotherTab();
  return { first, second, counter };
}

test.describe('多个浏览器标签页：同一时间只有一个能编辑', () => {
  test('第二个标签页打开后是只读的：顶上提示、带「在这里编辑」；能看、能滚动、能切画布，改不了卡片内容，什么都不写', async ({
    page,
  }) => {
    const first = new StoragePage(page);
    await first.open();
    const note = await first.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await first.dispatchTab(note.tabId, 'write', { text: '第一个标签页写的' });
    await first.dispatchTab(note.tabId, 'save', {});
    await first.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
    await expect.poll(async () => (await first.canvas()).cards).toEqual([]);
    const elsewhere = await first.placeCard(CARDS.counter, { col: 0, row: 0, w: 8, h: 6 });
    await first.railButton('主页').click(WITHOUT_SCROLLING);
    await expect(first.noteBox(note.cardId)).toBeVisible();
    await first.settle();
    const before = await first.dump();

    const second = await first.openAnotherTab();
    await second.expectStatus(OTHER_TAB);
    await expect(second.banner).toContainText(OTHER_TAB_EDITING);
    await expect(second.banner.getByRole('button', { name: '在这里编辑' })).toBeVisible();
    expect(await second.canvasList()).toEqual(await first.canvasList());
    await expect(second.noteBox(note.cardId)).toHaveValue('第一个标签页写的');
    await expect(second.noteBox(note.cardId)).toBeDisabled();
    await expect(second.dispatchTab(note.tabId, 'write', { text: '改一下' })).rejects.toThrow(
      READ_ONLY_ERROR,
    );
    // 改布局、改图标栏的命令也被拒掉
    await expect(
      second.dispatchCanvas('moveCard', {
        cardId: note.cardId,
        rect: { col: 10, row: 4, w: 8, h: 6 },
      }),
    ).rejects.toThrow(READ_ONLY_ERROR);
    await expect(
      second.dispatchCanvasList('createCanvas', { name: '只读里新建的', icon: 'code' }),
    ).rejects.toThrow(READ_ONLY_ERROR);
    // 能滚动
    const { colPx } = await second.cellSize();
    await second.scrollTo(3 * colPx);
    expect(await second.settledScrollLeft()).toBeGreaterThan(0);
    // 能切画布
    await second.railButton('第二张').click(WITHOUT_SCROLLING);
    await expect(second.counterDisplay(elsewhere.cardId)).toHaveText('0');
    await expect(
      second.card(elsewhere.cardId).getByRole('button', { name: '加一' }),
    ).toBeDisabled();
    await second.flush();
    expect(await second.dump()).toEqual(before);
    expect(await second.status()).toEqual(OTHER_TAB);
  });

  test('第一个标签页改了布局和内容，第二个跟着看到', async ({ page }) => {
    const { first, second, counter } = await openTwoTabs(page);
    await expect(second.counterDisplay(counter.cardId)).toHaveText('1');
    const movedRect = { col: 10, row: 4, w: 8, h: 6 };
    await first.dispatchCanvas('moveCard', { cardId: counter.cardId, rect: movedRect });
    await first.card(counter.cardId).getByRole('button', { name: '加一' }).click(WITHOUT_SCROLLING);
    await first.card(counter.cardId).getByRole('button', { name: '加一' }).click(WITHOUT_SCROLLING);
    await expect(first.counterDisplay(counter.cardId)).toHaveText('3');

    await expect.poll(() => second.rectOf(counter.cardId)).toEqual(movedRect);
    await second.expectCardAt(counter.cardId, movedRect);
    await expect(second.counterDisplay(counter.cardId)).toHaveText('3');
    expect(await second.status()).toEqual(OTHER_TAB);
  });

  test('第一个标签页改了画布的名字和图标，第二个的图标栏跟着变', async ({ page }) => {
    const { first, second } = await openTwoTabs(page);
    const { activeCanvasId } = await first.canvasList();
    await first.dispatchCanvasList('renameCanvas', { canvasId: activeCanvasId, name: '改过名' });
    await first.dispatchCanvasList('setCanvasIcon', { canvasId: activeCanvasId, icon: 'code' });
    await expect
      .poll(async () => (await second.canvasList()).canvases)
      .toEqual([{ id: activeCanvasId, name: '改过名', icon: 'code' }]);
    await expect(second.railButton('改过名')).toBeVisible();
  });

  test('第二个点「在这里编辑」接管：第一个转成只读，它排着没写进去的改动一条都写不进去', async ({
    page,
  }) => {
    const { first, second, counter } = await openTwoTabs(page);
    // 让第一个的写入一直失败：改动都排在它的队列里
    await first.failWrites('failed', ALWAYS);
    await first.dispatchTab(counter.tabId, 'increment', {});
    await first.dispatchTab(counter.tabId, 'increment', {});
    await first.expectStatus({ mode: 'editing', problem: 'failed' });

    await second.banner.getByRole('button', { name: '在这里编辑' }).click(WITHOUT_SCROLLING);
    await second.expectEditor();
    await expect(second.banner).toHaveCount(0);
    await first.expectStatus(OTHER_TAB);
    await expect(first.banner).toContainText(OTHER_TAB_EDITING);
    // 第一个丢掉了没写的改动，按存储重新显示
    await expect(first.counterDisplay(counter.cardId)).toHaveText('1');
    expect(storedTabState(await second.dump(), counter.tabId)).toMatchObject({
      state: { count: 1 },
    });

    // 接管的这个照常能写；写完存储里还是它的，第一个排着的那几次加一始终没进来
    await second
      .card(counter.cardId)
      .getByRole('button', { name: '加一' })
      .click(WITHOUT_SCROLLING);
    await second.flush();
    expect(storedTabState(await second.dump(), counter.tabId)).toMatchObject({
      state: { count: 2 },
    });
    await expect(first.counterDisplay(counter.cardId)).toHaveText('2');
  });

  test('关掉编辑的那个，只读的自动接手：先重新读一遍存储，再转成可编辑', async ({ page }) => {
    const { first, second, counter } = await openTwoTabs(page);
    await expect(second.counterDisplay(counter.cardId)).toHaveText('1');
    // 不经页面直接改存储：不广播，第二个不知道，只有接手前重新读一遍才看得到
    const dump = await first.dump();
    const { activeCanvasId } = await first.canvasList();
    const changed = counterState({ tabId: counter.tabId, canvasId: activeCanvasId ?? '' }, 42);
    await first.seed({
      ...dump,
      tabStates: dump.tabStates.map((entry) =>
        entry.key === counter.tabId ? { key: entry.key, value: changed } : entry,
      ),
    });
    await expect(second.counterDisplay(counter.cardId)).toHaveText('1');

    await first.page.close();
    await second.expectEditor();
    await expect(second.banner).toHaveCount(0);
    await expect(second.counterDisplay(counter.cardId)).toHaveText('42');
    await second
      .card(counter.cardId)
      .getByRole('button', { name: '加一' })
      .click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => storedTabState(await second.dump(), counter.tabId))
      .toMatchObject({ state: { count: 43 } });
    expect(await second.status()).toEqual(EDITING);
  });
});
