import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { canvasChangeOf, StoragePage, storedCanvas, storedTabState } from './storage-page.ts';

test.use({ locale: 'zh-CN' });

// 停下来记进存储的镜头：平移过、缩小过
const SAVED_CAMERA = { x: 160, y: -40, zoom: 0.8 };
// 停住页面里的时钟时往前跳一点，免得停在页面此刻的时间之前
const PAUSE_AHEAD_MS = 1000;

async function activeCanvasIdOf(storage: StoragePage): Promise<string> {
  const { activeCanvasId } = await storage.canvasList();
  if (activeCanvasId === null) {
    throw new Error('一张画布都没有');
  }
  return activeCanvasId;
}

async function incrementTimes(
  storage: StoragePage,
  target: { readonly tabId: string; readonly times: number },
): Promise<void> {
  for (let count = 0; count < target.times; count += 1) {
    await storage.dispatchTab(target.tabId, 'increment', {});
  }
}

test.describe('存下来、读回来', () => {
  test('首次打开（没有任何存储）：只有一张空的「主页」，存储里也只有它；刷新后还是这一张，写入权编号加一', async ({
    page,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const list = await storage.canvasList();
    expect(list.canvases).toEqual([expect.objectContaining({ name: '主页', icon: 'house' })]);
    const homeId = await activeCanvasIdOf(storage);
    expect(homeId).toBe(list.canvases[0]?.id);
    expect((await storage.canvas()).cards).toEqual([]);
    await storage.settle();
    const dump = await storage.dump();
    expect(dump.list).toEqual({ activeCanvasId: homeId, canvasOrder: [homeId] });
    expect(dump.meta).toMatchObject({ editorEpoch: 1 });
    expect(dump.canvases).toEqual([
      {
        key: homeId,
        value: {
          id: homeId,
          name: '主页',
          icon: 'house',
          camera: { x: 0, y: 0, zoom: 1 },
          cards: [],
          groupCards: {},
        },
      },
    ]);
    expect(dump.tabStates).toEqual([]);
    expect(dump.quarantine).toEqual([]);

    await storage.reloadAsEditor();
    expect(await storage.canvasList()).toEqual(list);
    await expect.poll(async () => (await storage.dump()).meta).toMatchObject({ editorEpoch: 2 });
  });

  test('刷新后一切照旧：画布列表的顺序、名字、图标和当前画布，卡的位置和叠放、空白页签和镜头，便签的文字、计数器的数字', async ({
    page,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const homeId = await activeCanvasIdOf(storage);
    const homeCounter = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await incrementTimes(storage, { tabId: homeCounter.tabId, times: 5 });
    // 还没选卡片类型的空白卡（需求 0007）
    const blankCardId = await storage.createBlankCardByRightClick({ x: 480, y: 80 });

    await storage.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
    const secondId = await activeCanvasIdOf(storage);
    await expect.poll(async () => (await storage.canvas()).cards).toEqual([]);
    // 便签，里面再加一个计数器页签，然后切回便签
    const note = await storage.placeCard(CARDS.note, { x: 240, y: 40, w: 308, h: 228 });
    const noteCounterTabId = await storage.addTab(note.cardId, CARDS.counter);
    await incrementTimes(storage, { tabId: noteCounterTabId, times: 7 });
    await storage.tabButton(note.tabId).click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => (await storage.cardState(note.cardId)).activeTabId)
      .toBe(note.tabId);
    await storage.fillWithoutScrolling(storage.noteBox(note.cardId), '周会纪要');
    await storage.card(note.cardId).getByRole('button', { name: '保存' }).click(WITHOUT_SCROLLING);
    await storage.fillWithoutScrolling(storage.noteBox(note.cardId), '周会纪要\n第二行');
    // 两张计数器叠在便签上：叠放的上下层也要存下来
    const lower = await storage.placeCard(CARDS.counter, { x: 400, y: 120, w: 308, h: 188 });
    const upper = await storage.placeCard(CARDS.counter, { x: 480, y: 200, w: 308, h: 188 });
    await incrementTimes(storage, { tabId: lower.tabId, times: 1 });
    await incrementTimes(storage, { tabId: upper.tabId, times: 2 });
    // 画布列表：主页改名、换图标，第二张挪到最前面；当前画布是第二张
    await storage.dispatchCanvasList('renameCanvas', { canvasId: homeId, name: '首页' });
    await storage.dispatchCanvasList('setCanvasIcon', { canvasId: homeId, icon: 'note' });
    await storage.dispatchCanvasList('moveCanvas', { canvasId: secondId, index: 0 });
    // 镜头停下后记进画布
    await storage.setCamera(SAVED_CAMERA);
    await expect.poll(async () => (await storage.canvas()).camera).toEqual(SAVED_CAMERA);
    const listBefore = await storage.canvasList();
    expect(listBefore.canvases.map((canvas) => [canvas.id, canvas.name, canvas.icon])).toEqual([
      [secondId, '第二张', 'code'],
      [homeId, '首页', 'note'],
    ]);
    expect(listBefore.activeCanvasId).toBe(secondId);
    const cardsBefore = (await storage.canvas()).cards;
    await storage.flush();

    await storage.reloadAsEditor();
    expect(await storage.canvasList()).toEqual(listBefore);
    const restored = await storage.canvas();
    expect(restored.camera).toEqual(SAVED_CAMERA);
    expect(restored.cards).toEqual(cardsBefore);
    await expect.poll(() => storage.camera()).toEqual(SAVED_CAMERA);
    await storage.expectCardAt(note.cardId, await storage.rectOf(note.cardId));
    await storage.expectCardAt(upper.cardId, await storage.rectOf(upper.cardId));
    // 叠着的地方露出来的还是后放的那张
    const overlap = await storage.screenPointOf({ x: 600, y: 250 });
    expect(await storage.cardIdAtPoint(overlap)).toBe(upper.cardId);
    await expect
      .poll(() => storage.tabState(note.tabId))
      .toEqual({ draft: '周会纪要\n第二行', saved: '周会纪要' });
    await expect(storage.noteBox(note.cardId)).toHaveValue('周会纪要\n第二行');
    await expect(storage.dirtyMarkers(note.cardId)).toHaveCount(1);
    await expect.poll(() => storage.tabState(noteCounterTabId)).toEqual({ count: 7 });
    await expect(storage.counterDisplay(lower.cardId)).toHaveText('1');
    await expect(storage.counterDisplay(upper.cardId)).toHaveText('2');

    // 另一张画布的布局和内容也在
    await storage.switchCanvasTo('首页');
    await expect.poll(() => activeCanvasIdOf(storage)).toBe(homeId);
    await expect(storage.counterDisplay(homeCounter.cardId)).toHaveText('5');
    expect(await storage.rectOf(homeCounter.cardId)).toEqual({ x: 0, y: 0, w: 308, h: 228 });
    expect(await storage.componentsOf(blankCardId)).toEqual(['blank']);
    await expect(storage.cardTypeGrid(blankCardId)).toBeVisible();
  });

  test('一张画布都没有（画布删光了）也存得下、读得回：刷新后还是一张都没有，画布区写着「还没有画布」', async ({
    page,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    await storage.settle();
    await storage.openCanvasList();
    await storage.canvasRow('主页').click({ ...WITHOUT_SCROLLING, button: 'right' });
    await page.getByRole('menuitem', { name: /^删除画布/ }).click(WITHOUT_SCROLLING);
    await expect.poll(() => storage.canvasList()).toEqual({ canvases: [], activeCanvasId: null });
    await expect
      .poll(async () => (await storage.dump()).list)
      .toEqual({ activeCanvasId: null, canvasOrder: [] });
    expect((await storage.dump()).canvases).toEqual([]);

    await storage.reloadAsEditor();
    expect(await storage.canvasList()).toEqual({ canvases: [], activeCanvasId: null });
    await expect(storage.canvasArea).toContainText('还没有画布');
    expect((await storage.dump()).canvases).toEqual([]);
  });

  test('页面意外结束：之前已经写进去的布局和内容都在，最多丢最后那次还没写进去的内容改动', async ({
    page,
    context,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const canvasId = await activeCanvasIdOf(storage);
    const counter = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await storage.settle();
    const movedRect = { x: 400, y: 160, w: 308, h: 228 };
    await storage.dispatchCanvas('moveCard', { cardId: counter.cardId, rect: movedRect });
    await storage.dispatchTab(counter.tabId, 'increment', {});
    // 不冲刷：布局在下一帧、内容在约 300 毫秒后自己写进去
    await expect
      .poll(async () => storedCanvas(await storage.dump(), canvasId))
      .toMatchObject({ cards: [expect.objectContaining({ id: counter.cardId, rect: movedRect })] });
    await expect
      .poll(async () => storedTabState(await storage.dump(), counter.tabId))
      .toMatchObject({ state: { count: 1 } });
    // 再加一，不等它写进去就直接关掉页面，不跑 beforeunload
    await storage.dispatchTab(counter.tabId, 'increment', {});
    await page.close({ runBeforeUnload: false });

    const reopened = new StoragePage(await context.newPage());
    await reopened.open();
    await reopened.expectEditor();
    expect(await reopened.rectOf(counter.cardId)).toEqual(movedRect);
    await expect.poll(async () => (await reopened.tab(counter.tabId))?.status).toBe('ready');
    // 关页面时那次改动可能赶上了冲刷，也可能丢了；丢也只丢这一次，不会更早、不会是半截
    expect([{ count: 1 }, { count: 2 }]).toContainEqual(await reopened.tabState(counter.tabId));
  });

  test('页面转成隐藏时马上写掉：还没到下一帧的布局、还在防抖里的内容都写进去，刷新后都在', async ({
    page,
  }) => {
    // 停住页面里的时钟：防抖的计时器和动画帧都不会来，存储里出现的改动只能是转成隐藏时冲刷进去的
    await page.clock.install();
    const storage = new StoragePage(page);
    await storage.open();
    const canvasId = await activeCanvasIdOf(storage);
    const counter = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await storage.settle();
    await page.clock.pauseAt(Date.now() + PAUSE_AHEAD_MS);
    const movedRect = { x: 480, y: 80, w: 308, h: 228 };
    await storage.dispatchCanvas('moveCard', { cardId: counter.cardId, rect: movedRect });
    await storage.dispatchTab(counter.tabId, 'increment', {});
    const frozen = await storage.dump();
    expect(storedCanvas(frozen, canvasId)).toMatchObject({
      cards: [
        expect.objectContaining({ id: counter.cardId, rect: { x: 0, y: 0, w: 308, h: 228 } }),
      ],
    });
    expect(storedTabState(frozen, counter.tabId)).toBeUndefined();

    // 自动化接口改不了页面的可见状态：盖住 visibilityState 再发事件，走的是页面自己的监听
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect
      .poll(async () => storedCanvas(await storage.dump(), canvasId))
      .toMatchObject({ cards: [expect.objectContaining({ id: counter.cardId, rect: movedRect })] });
    await expect
      .poll(async () => storedTabState(await storage.dump(), counter.tabId))
      .toMatchObject({ state: { count: 1 } });

    await page.clock.resume();
    await storage.reloadAsEditor();
    expect(await storage.rectOf(counter.cardId)).toEqual(movedRect);
    await expect(storage.counterDisplay(counter.cardId)).toHaveText('1');
  });
});

test.describe('关页签、关卡片、删画布：布局和页签内容在同一个事务里改', () => {
  test('关掉一个页签：卡里少了它，存储里它的内容也没了，只写了一个事务', async ({ page }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const canvasId = await activeCanvasIdOf(storage);
    const card = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 388, h: 228 });
    const secondTabId = await storage.addTab(card.cardId, CARDS.counter);
    await incrementTimes(storage, { tabId: card.tabId, times: 2 });
    await incrementTimes(storage, { tabId: secondTabId, times: 3 });
    await storage.settle();
    expect(storedTabState(await storage.dump(), secondTabId)).toMatchObject({
      state: { count: 3 },
    });
    await storage.recordBroadcasts();

    await storage
      .tabButton(secondTabId)
      .getByRole('button', { name: /^关闭页签/ })
      .click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => storedTabState(await storage.dump(), secondTabId))
      .toBeUndefined();
    const dump = await storage.dump();
    expect(storedCanvas(dump, canvasId)).toMatchObject({
      cards: [
        expect.objectContaining({
          id: card.cardId,
          tabs: [expect.objectContaining({ id: card.tabId })],
        }),
      ],
    });
    expect(storedTabState(dump, card.tabId)).toMatchObject({ state: { count: 2 } });
    expect((await storage.recordedBroadcasts()).map(canvasChangeOf)).toEqual([
      { canvasIds: [canvasId], isListChanged: false },
    ]);
  });

  test('关掉一张卡：画布记录里没了它，它所有页签的内容也没了，只写了一个事务', async ({ page }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const canvasId = await activeCanvasIdOf(storage);
    const closing = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 388, h: 228 });
    const closingSecondTabId = await storage.addTab(closing.cardId, CARDS.counter);
    const kept = await storage.placeCard(CARDS.counter, { x: 480, y: 0, w: 308, h: 228 });
    await incrementTimes(storage, { tabId: closing.tabId, times: 1 });
    await incrementTimes(storage, { tabId: closingSecondTabId, times: 2 });
    await incrementTimes(storage, { tabId: kept.tabId, times: 4 });
    // 按下卡里任何地方都会把它排到最上面（需求 0186），那是另一次写入：先让要关的这张在最上面，
    // 点关闭就只有关卡这一件事，不然按下和松开隔没隔一帧决定置顶跟关卡是一个事务还是两个
    await storage.dispatchCanvas('raiseCard', { cardId: closing.cardId });
    await storage.settle();
    await storage.recordBroadcasts();

    await storage.cardButton(closing.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(storage.card(closing.cardId)).toHaveCount(0);
    await expect
      .poll(async () => (await storage.dump()).tabStates.map((entry) => entry.key))
      .toEqual([kept.tabId]);
    expect(storedCanvas(await storage.dump(), canvasId)).toMatchObject({
      cards: [expect.objectContaining({ id: kept.cardId })],
    });
    expect((await storage.recordedBroadcasts()).map(canvasChangeOf)).toEqual([
      { canvasIds: [canvasId], isListChanged: false },
    ]);
  });

  test('删掉一张画布：画布列表、它的记录和它所有页签的内容一起删掉，只写了一个事务', async ({
    page,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const homeId = await activeCanvasIdOf(storage);
    const homeCard = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await incrementTimes(storage, { tabId: homeCard.tabId, times: 1 });
    await storage.dispatchCanvasList('createCanvas', { name: '要删的', icon: 'code' });
    const deletedId = await activeCanvasIdOf(storage);
    await expect.poll(async () => (await storage.canvas()).cards).toEqual([]);
    const first = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    const second = await storage.placeCard(CARDS.note, { x: 400, y: 0, w: 308, h: 228 });
    await incrementTimes(storage, { tabId: first.tabId, times: 3 });
    await storage.dispatchTab(second.tabId, 'write', { text: '要删的便签' });
    await storage.dispatchTab(second.tabId, 'save', {});
    await storage.settle();
    expect((await storage.dump()).tabStates.map((entry) => entry.key).toSorted()).toEqual(
      [homeCard.tabId, first.tabId, second.tabId].toSorted(),
    );
    await storage.recordBroadcasts();

    await storage.openCanvasList();
    await storage.canvasRow('要删的').click({ ...WITHOUT_SCROLLING, button: 'right' });
    // 删画布不再弹确认（需求 0196），存储里马上删掉
    await page.getByRole('menuitem', { name: /^删除画布/ }).click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => (await storage.dump()).canvases.map((entry) => entry.key))
      .toEqual([homeId]);
    const dump = await storage.dump();
    expect(dump.list).toEqual({ activeCanvasId: homeId, canvasOrder: [homeId] });
    expect(dump.tabStates.map((entry) => entry.key)).toEqual([homeCard.tabId]);
    expect((await storage.recordedBroadcasts()).map(canvasChangeOf)).toEqual([
      { canvasIds: [deletedId], isListChanged: true },
    ]);
  });
});
