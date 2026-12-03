import { expect, test } from '@playwright/test';
import { DEMO, WorkbenchPage, type GridRect } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 便签想要的大小是 6 列 × 8 行，计数器 5 × 5；最小尺寸 4 × 3

/**
 * 固定一张原来在第 0 列第 4 行的 8 × 6 便签，把挡路的卡挪到滚动画布的 `blockerRect`，再取消固定，
 * 返回便签落到了哪。第 20 列还有一张卡，固定区之外的这一屏不是空的。
 */
async function unpinAfterBlocking(
  workbench: WorkbenchPage,
  blockerRect: GridRect,
): Promise<GridRect> {
  const pinned = await workbench.placeCard(DEMO.note, { col: 0, row: 4, w: 8, h: 6 });
  await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
  const blocker = await workbench.placeCard(DEMO.counter, { col: 12, row: 0, w: 4, h: 3 });
  await workbench.cardButton(pinned.cardId, '固定').click();
  await expect.poll(async () => (await workbench.canvas()).scrollCol).toBe(8);
  await workbench.dispatchCanvas('moveCard', { cardId: blocker.cardId, rect: blockerRect });
  expect(await workbench.rectOf(blocker.cardId)).toEqual(blockerRect);
  await workbench.cardButton(pinned.cardId, '取消固定').click();
  await expect(workbench.card(pinned.cardId)).toHaveAttribute('data-pinned', 'false');
  await workbench.expectNoOverlap();
  return workbench.rectOf(pinned.cardId);
}

test.describe('卡片：右键新建', () => {
  test('右键画布空白处弹出「新建卡片」，列出已登记的卡片类型；选一种后卡片出现在画布上', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const point = await workbench.cellCenter({ col: 5, row: 5 });
    await page.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: '新建卡片' });
    await expect(menu).toBeVisible();
    await expect(menu.getByText('新建卡片', { exact: true })).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText([
      '建不起来的卡',
      '计数器',
      '出错卡',
      '便签',
    ]);
    await menu.getByRole('menuitem', { name: '计数器' }).click();
    await expect(menu).toBeHidden();
    const { cards } = await workbench.canvas();
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card?.tabs.map((tab) => tab.component)).toEqual([DEMO.counter]);
    await expect(page.getByRole('status', { name: '计数器' })).toHaveText('0');
  });

  test('右键新建 ①：盖住右键点的那一格，按这种卡想要的大小放下，从点的地方往右下长', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    const cardId = await workbench.createCardByRightClick({ col: 10, row: 2 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 10, row: 2, w: 6, h: 8 });
    await workbench.expectCardAt(cardId, { col: 10, row: 2, w: 6, h: 8 });
    await workbench.expectNoOverlap();
  });

  test('右键新建 ①：放不下想要的大小时，盖住那一格放能放下的最大一块，不小于最小尺寸', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    // 两张卡之间只留 4 列宽的一条空隙
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 16 });
    await workbench.placeCard(DEMO.counter, { col: 12, row: 0, w: 8, h: 16 });
    const cardId = await workbench.createCardByRightClick({ col: 9, row: 5 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 8, row: 5, w: 4, h: 8 });
    await workbench.expectCardAt(cardId, { col: 8, row: 5, w: 4, h: 8 });
    await workbench.expectNoOverlap();
  });

  test('右键新建 ②：点的那一格放不下最小尺寸时，在当前这一屏里找够大的空位', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    // 第 10～12 列只有 3 列宽，放不下最小 4 列；第 21～31 列空着
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 10, h: 16 });
    await workbench.placeCard(DEMO.counter, { col: 13, row: 0, w: 8, h: 16 });
    const cardId = await workbench.createCardByRightClick({ col: 11, row: 5 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 21, row: 0, w: 6, h: 8 });
    await workbench.expectCardAt(cardId, { col: 21, row: 0, w: 6, h: 8 });
    await workbench.expectNoOverlap();
  });

  test('右键新建 ③：这一屏里也没有够大的空位时，接在最右边那张卡后面', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 10, h: 16 });
    await workbench.placeCard(DEMO.counter, { col: 13, row: 0, w: 19, h: 16 });
    await workbench.placeCard(DEMO.counter, { col: 40, row: 0, w: 4, h: 4 });
    const cardId = await workbench.createCardByRightClick({ col: 11, row: 5 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 44, row: 0, w: 6, h: 8 });
    await workbench.expectCardAt(cardId, { col: 44, row: 0, w: 6, h: 8 });
    await workbench.expectNoOverlap();
  });

  test('右键点在卡片上不弹「新建卡片」', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.card(note.cardId).getByRole('textbox').click({ button: 'right' });
    await expect(page.getByRole('menu', { name: '新建卡片' })).toHaveCount(0);
  });
});

test.describe('卡片：移动', () => {
  test('拖标题栏：移动不到 4 像素不算拖；拖动中显示落点预览，松手挪到落点', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const counter = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const card = workbench.card(counter.cardId);
    const grab = await workbench.grabPoint(counter.cardId);
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x + 3, grab.y);
    await expect(card).toHaveAttribute('data-lifted', 'false');
    await expect(workbench.dropPreview).toHaveCount(0);
    await page.mouse.up();
    expect(await workbench.rectOf(counter.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });

    const { colPx, rowPx } = await workbench.cellSize();
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x + 3 * colPx, grab.y + 2 * rowPx, { steps: 6 });
    await expect(card).toHaveAttribute('data-lifted', 'true');
    await expect(workbench.dropPreview).toHaveAttribute('data-valid', 'true');
    await workbench.expectBox(workbench.dropPreview, () =>
      workbench.screenBoxOf({ col: 13, row: 2, w: 8, h: 6 }),
    );
    // 拖动中只改 transform，模型还没变
    expect(await workbench.rectOf(counter.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    await page.mouse.up();
    await expect(workbench.dropPreview).toHaveCount(0);
    expect(await workbench.rectOf(counter.cardId)).toEqual({ col: 13, row: 2, w: 8, h: 6 });
    await workbench.expectCardAt(counter.cardId, { col: 13, row: 2, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('移动：落点被占时吸附到 2 格以内最近的空位', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const counter = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    // 往左挪 3 列会压住便签最右边一列，最近的空位是往右一格；预览框画在吸附后的位置
    const grab = await workbench.grabPoint(counter.cardId);
    const { colPx } = await workbench.cellSize();
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x - 3 * colPx, grab.y, { steps: 6 });
    await expect(workbench.dropPreview).toHaveAttribute('data-valid', 'true');
    await workbench.expectBox(workbench.dropPreview, () =>
      workbench.screenBoxOf({ col: 8, row: 0, w: 8, h: 6 }),
    );
    await page.mouse.up();
    await expect
      .poll(() => workbench.rectOf(counter.cardId))
      .toEqual({ col: 8, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(note.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(counter.cardId, { col: 8, row: 0, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('移动：附近都没有空位时预览变红，松手后回到原处并提示', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 16, h: 16 });
    const counter = await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 6, h: 6 });
    const before = await workbench.boxOf(workbench.card(counter.cardId));
    const grab = await workbench.grabPoint(counter.cardId);
    const { colPx, rowPx } = await workbench.cellSize();
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x - 16 * colPx, grab.y + 4 * rowPx, { steps: 8 });
    await expect(workbench.dropPreview).toHaveAttribute('data-valid', 'false');
    await page.mouse.up();
    await expect(workbench.toast('这里放不下，卡片回到了原位')).toBeVisible();
    expect(await workbench.rectOf(counter.cardId)).toEqual({ col: 20, row: 0, w: 6, h: 6 });
    await workbench.expectBox(workbench.card(counter.cardId), before);
    await workbench.expectNoOverlap();
  });

  test('移动：拖到画布区右边缘停留约半秒，画布自动往右滚', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const counter = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 6, h: 6 });
    const area = await workbench.areaBox();
    const grab = await workbench.grabPoint(counter.cardId);
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width - 10, grab.y, { steps: 8 });
    const reachedEdgeAt = Date.now();
    // 刚到边缘时还不滚：要先停留一会儿，免得拖着经过边缘时画布乱跑
    expect(await workbench.scrollLeft()).toBe(0);
    await expect.poll(() => workbench.scrollLeft(), { timeout: 3000 }).toBeGreaterThan(0);
    expect(Date.now() - reachedEdgeAt).toBeGreaterThanOrEqual(400);
    // 指针回到画布区中间，自动滚动停下，再松手：落点按指针移动的距离加上画布滚过的距离算
    const dropX = area.x + area.width / 2;
    await page.mouse.move(dropX, grab.y, { steps: 4 });
    const scrollLeft = await workbench.scrollLeft();
    await page.mouse.up();
    expect(await workbench.scrollLeft()).toBe(scrollLeft);
    const { colPx } = await workbench.cellSize();
    const expectedCol = Math.round(10 + (dropX - grab.x + scrollLeft) / colPx);
    await expect
      .poll(() => workbench.rectOf(counter.cardId))
      .toEqual({ col: expectedCol, row: 0, w: 6, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('移动：拖到画布区左边缘停留约半秒，画布自动往左滚', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const counter = await workbench.placeCard(DEMO.counter, { col: 40, row: 0, w: 6, h: 6 });
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(20 * colPx);
    const startScroll = await workbench.scrollLeft();
    const area = await workbench.areaBox();
    const grab = await workbench.grabPoint(counter.cardId);
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(area.x + 10, grab.y, { steps: 8 });
    expect(await workbench.scrollLeft()).toBe(startScroll);
    await expect.poll(() => workbench.scrollLeft(), { timeout: 3000 }).toBeLessThan(startScroll);
    const dropX = area.x + area.width / 2;
    await page.mouse.move(dropX, grab.y, { steps: 4 });
    const scrollLeft = await workbench.scrollLeft();
    await page.mouse.up();
    const expectedCol = Math.round(40 + (dropX - grab.x + scrollLeft - startScroll) / colPx);
    await expect
      .poll(() => workbench.rectOf(counter.cardId))
      .toEqual({ col: expectedCol, row: 0, w: 6, h: 6 });
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：不重叠', () => {
  test('新建、移动、缩放、拖出页签、合并、固定、取消固定之后，同一区里的卡都不重叠；固定区和滚动画布分开算', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 8 });
    const second = await workbench.placeCard(DEMO.counter, { col: 9, row: 0, w: 8, h: 8 });
    // 右键点在空白处，新卡紧贴着已有的卡
    const third = await workbench.createCardByRightClick({ col: 17, row: 2 }, '计数器');
    await workbench.expectNoOverlap();
    // 拖到压住别的卡的地方：吸附到空位
    await workbench.dragCardBy(third, { cols: -4, rows: 0 });
    await workbench.expectNoOverlap();
    // 往邻居那边缩放：停在邻居边上
    const handle = await workbench.centerOf(workbench.resizeHandle(first.cardId, 'e'));
    await workbench.drag(handle, await workbench.gridPoint({ col: 14, row: 4 }));
    await workbench.expectNoOverlap();
    // 拖出页签变新卡
    const extraTabId = await workbench.addTab(second.cardId, DEMO.note);
    await workbench.drag(
      await workbench.centerOf(workbench.tabButton(extraTabId)),
      await workbench.cellCenter({ col: 1, row: 10 }),
    );
    await expect.poll(() => workbench.cardIdOfTab(extraTabId)).not.toBe(second.cardId);
    await workbench.expectNoOverlap();
    // 固定一张卡：固定区和滚动画布各算各的，滚动画布里的卡可以占跟它同样的网格坐标
    await workbench.cardButton(first.cardId, '固定').click();
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-pinned', 'true');
    const pinnedRect = await workbench.rectOf(first.cardId);
    expect(pinnedRect).toEqual({ col: 0, row: 0, w: 9, h: 8 });
    await workbench.dispatchCanvas('moveCard', {
      cardId: second.cardId,
      rect: { col: 0, row: 0, w: 8, h: 8 },
    });
    expect(await workbench.rectOf(second.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 8 });
    await workbench.expectNoOverlap();
    // 取消固定：原位被占，换到空位
    await workbench.cardButton(first.cardId, '取消固定').click();
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-pinned', 'false');
    await workbench.expectNoOverlap();
    // 整张卡合并
    await workbench.drag(await workbench.grabPoint(third), await workbench.grabPoint(first.cardId));
    await expect(workbench.card(third)).toHaveCount(0);
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：整张卡合并', () => {
  test('拖一张卡的标题栏停在别的卡标题栏上提示「并成页签」，松手后页签都挪过去，被拖的卡消失', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 10, h: 6 });
    const target = await workbench.placeCard(DEMO.counter, { col: 12, row: 0, w: 10, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 0, row: 8, w: 6, h: 6 });
    const secondTabId = await workbench.addTab(source.cardId, DEMO.counter);
    await workbench.dispatchTab(secondTabId, 'increment', {});
    // 被拖的卡当前页签切回便签：合并后目标卡的当前页签要变成它
    await workbench.dispatchCanvas('activateTab', { tabId: source.tabId });
    const grab = await workbench.grabPoint(source.cardId);
    const drop = await workbench.grabPoint(target.cardId);
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(drop.x, drop.y, { steps: 8 });
    await expect(workbench.header(target.cardId)).toHaveAttribute('data-merge-target', 'true');
    await expect(workbench.header(target.cardId)).toContainText('松手并成页签');
    await page.mouse.up();
    await expect(workbench.card(source.cardId)).toHaveCount(0);
    const merged = await workbench.cardState(target.cardId);
    expect(merged.tabs.map((tab) => tab.id)).toEqual([target.tabId, source.tabId, secondTabId]);
    expect(merged.activeTabId).toBe(source.tabId);
    expect(merged.rect).toEqual({ col: 12, row: 0, w: 10, h: 6 });
    await expect(workbench.tabButton(source.tabId)).toHaveAttribute('aria-selected', 'true');
    expect(await workbench.tabState(secondTabId)).toEqual({ count: 1 });
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：缩放', () => {
  test('拖右边只动右边，碰到邻居就停，不动别的卡', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const right = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const before = await workbench.boxOf(workbench.card(left.cardId));
    const handle = await workbench.centerOf(workbench.resizeHandle(left.cardId, 'e'));
    const target = await workbench.gridPoint({ col: 14, row: 3 });
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 6 });
    // 拖动中：左边、上边、高度不变，右边停在邻居左边
    const during = await workbench.boxOf(workbench.card(left.cardId));
    expect(during.x).toBeCloseTo(before.x, 0);
    expect(during.y).toBeCloseTo(before.y, 0);
    expect(during.height).toBeCloseTo(before.height, 0);
    const expected = await workbench.screenBoxOf({ col: 0, row: 0, w: 10, h: 6 });
    expect(during.width).toBeCloseTo(expected.width, 0);
    await page.mouse.up();
    await expect.poll(() => workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 0, w: 10, h: 6 });
    expect(await workbench.rectOf(right.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(left.cardId, { col: 0, row: 0, w: 10, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('拖下边、左边缩到最小 4 列 × 3 行就停；拖角两个方向一起变', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(DEMO.note, { col: 2, row: 2, w: 10, h: 8 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    const south = await workbench.centerOf(workbench.resizeHandle(card.cardId, 's'));
    const aboveTop = await workbench.gridPoint({ col: 5, row: 1 });
    await workbench.drag(south, { x: south.x, y: aboveTop.y });
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 2, row: 2, w: 10, h: 3 });

    const west = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'w'));
    const pastRight = await workbench.gridPoint({ col: 15, row: 3 });
    await workbench.drag(west, { x: pastRight.x, y: west.y });
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 8, row: 2, w: 4, h: 3 });

    const corner = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'nw'));
    const cornerTarget = await workbench.gridPoint({ col: 5, row: 0 });
    await workbench.drag(corner, cornerTarget);
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 5, row: 0, w: 7, h: 5 });
    await workbench.expectCardAt(card.cardId, { col: 5, row: 0, w: 7, h: 5 });
    await workbench.expectNoOverlap();
  });

  test('拖左边越过画布左边时停在画布边上', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(DEMO.note, { col: 2, row: 8, w: 6, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    const west = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'w'));
    const area = await workbench.areaBox();
    await workbench.drag(west, { x: area.x - 30, y: west.y });
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 0, row: 8, w: 8, h: 6 });
  });

  test('双击缩放边：往空白处一直伸到碰到邻居或画布边', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(DEMO.note, { col: 0, row: 2, w: 8, h: 6 });
    const right = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.resizeHandle(left.cardId, 'e').dblclick();
    await expect.poll(() => workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 2, w: 10, h: 6 });
    await workbench.resizeHandle(left.cardId, 's').dblclick();
    await expect
      .poll(() => workbench.rectOf(left.cardId))
      .toEqual({ col: 0, row: 2, w: 10, h: 14 });
    await workbench.resizeHandle(left.cardId, 'n').dblclick();
    await expect
      .poll(() => workbench.rectOf(left.cardId))
      .toEqual({ col: 0, row: 0, w: 10, h: 16 });
    // 右边没有邻居：伸到当前这一屏的右边，不会伸出去几百列
    await workbench.resizeHandle(right.cardId, 'e').dblclick();
    await expect
      .poll(() => workbench.rectOf(right.cardId))
      .toEqual({ col: 10, row: 0, w: 22, h: 6 });
    expect(await workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 0, w: 10, h: 16 });
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：固定', () => {
  test('固定：卡挪进左侧固定区，前后滚动画布里其他卡在屏幕上的位置不变', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const middle = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const right = await workbench.placeCard(DEMO.counter, { col: 20, row: 3, w: 8, h: 6 });
    const pinnedBefore = await workbench.boxOf(workbench.card(pinned.cardId));
    const middleBefore = await workbench.boxOf(workbench.card(middle.cardId));
    const rightBefore = await workbench.boxOf(workbench.card(right.cardId));
    await workbench.cardButton(pinned.cardId, '固定').click();
    await expect(workbench.card(pinned.cardId)).toHaveAttribute('data-pinned', 'true');
    await expect(workbench.cardButton(pinned.cardId, '取消固定')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const state = await workbench.cardState(pinned.cardId);
    expect(state.isPinned).toBe(true);
    expect(state.rect).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(middle.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    await expect.poll(async () => (await workbench.canvas()).scrollCol).toBe(8);
    await workbench.expectBox(workbench.card(pinned.cardId), pinnedBefore);
    await workbench.expectBox(workbench.card(middle.cardId), middleBefore);
    await workbench.expectBox(workbench.card(right.cardId), rightBefore);
    await workbench.expectNoOverlap();
  });

  test('固定的卡在滚动画布时不动，也不能拖动位置', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const other = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click();
    await expect(workbench.card(pinned.cardId)).toHaveAttribute('data-pinned', 'true');
    await expect(workbench.card(pinned.cardId)).toHaveAttribute('data-movable', 'false');
    const pinnedBox = await workbench.boxOf(workbench.card(pinned.cardId));
    const otherBox = await workbench.boxOf(workbench.card(other.cardId));
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo((await workbench.scrollLeft()) + 5 * colPx);
    await workbench.expectBox(workbench.card(other.cardId), {
      ...otherBox,
      x: otherBox.x - 5 * colPx,
    });
    await workbench.expectBox(workbench.card(pinned.cardId), pinnedBox);

    await workbench.dragCardBy(pinned.cardId, { cols: 2, rows: 3 });
    const state = await workbench.cardState(pinned.cardId);
    expect(state.isPinned).toBe(true);
    expect(state.rect).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    await workbench.expectBox(workbench.card(pinned.cardId), pinnedBox);
  });

  test('固定区右边至少给滚动画布留 8 列，放不下时提示「固定区放不下了」，不固定', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const wide = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 24, h: 16 });
    const other = await workbench.placeCard(DEMO.counter, { col: 26, row: 0, w: 6, h: 6 });
    await workbench.cardButton(wide.cardId, '固定').click();
    await expect(workbench.card(wide.cardId)).toHaveAttribute('data-pinned', 'true');
    const otherBox = await workbench.boxOf(workbench.card(other.cardId));
    await workbench.cardButton(other.cardId, '固定').click();
    await expect(workbench.toast('固定区放不下了')).toBeVisible();
    const state = await workbench.cardState(other.cardId);
    expect(state.isPinned).toBe(false);
    expect(state.rect).toEqual({ col: 26, row: 0, w: 6, h: 6 });
    await expect(workbench.card(other.cardId)).toHaveAttribute('data-pinned', 'false');
    await workbench.expectBox(workbench.card(other.cardId), otherBox);
  });

  test('取消固定：卡回到它此刻在屏幕上的位置，滚动画布里其他卡在屏幕上不动', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.note, { col: 0, row: 4, w: 8, h: 6 });
    const other = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click();
    await expect.poll(async () => (await workbench.canvas()).scrollCol).toBe(8);
    const { colPx } = await workbench.cellSize();
    // 固定以后再往右滚两列：取消固定后卡要落在它此刻在屏幕上的位置，即滚动画布的第 2 列
    await workbench.scrollTo(10 * colPx);
    // WebKit 的 scrollLeft 是整数像素，按列比
    await expect.poll(async () => Math.round((await workbench.scrollLeft()) / colPx)).toBe(10);
    const pinnedBox = await workbench.boxOf(workbench.card(pinned.cardId));
    const otherBox = await workbench.boxOf(workbench.card(other.cardId));
    await workbench.cardButton(pinned.cardId, '取消固定').click();
    await expect(workbench.card(pinned.cardId)).toHaveAttribute('data-pinned', 'false');
    const state = await workbench.cardState(pinned.cardId);
    expect(state.isPinned).toBe(false);
    expect(state.rect).toEqual({ col: 2, row: 4, w: 8, h: 6 });
    await workbench.expectBox(workbench.card(pinned.cardId), pinnedBox);
    await workbench.expectBox(workbench.card(other.cardId), otherBox);
    await workbench.expectNoOverlap();
  });

  test('取消固定：原来的位置被占了，就找 2 格以内的空位', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    // 挡住第 7 列、第 0～4 行：卡回不到第 4 行，往下挪一行就放得下
    const landed = await unpinAfterBlocking(workbench, { col: 7, row: 0, w: 4, h: 5 });
    expect(landed).toEqual({ col: 0, row: 5, w: 8, h: 6 });
  });

  test('取消固定：2 格以内也没有空位，就按新建卡片的规则放', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    // 这一屏里第 12～19 列空着，放得下原来的 8 × 6
    const landed = await unpinAfterBlocking(workbench, { col: 0, row: 0, w: 12, h: 16 });
    expect(landed).toEqual({ col: 12, row: 0, w: 8, h: 6 });
  });
});

test.describe('卡片：放大', () => {
  test('点放大按钮，卡临时铺满画布区、别的卡藏起来；再点还原，位置和大小不变', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const other = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const before = await workbench.boxOf(workbench.card(target.cardId));
    await workbench.cardButton(target.cardId, '放大').click();
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    await expect(workbench.header(target.cardId)).toContainText('临时放大 · Esc 还原');
    await expect(workbench.card(other.cardId)).toHaveAttribute('data-hidden', 'true');
    const area = await workbench.areaBox();
    await workbench.expectBox(workbench.card(target.cardId), {
      x: area.x + 8,
      y: area.y + 8,
      width: area.width - 16,
      height: area.height - 16,
    });
    const canvas = await workbench.canvas();
    expect(canvas.maximizedCardId).toBe(target.cardId);
    expect(await workbench.rectOf(target.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });

    await workbench.cardButton(target.cardId, '还原').click();
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    await expect(workbench.card(other.cardId)).toHaveAttribute('data-hidden', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
    await workbench.expectBox(workbench.card(target.cardId), before);
  });

  test('双击标题栏放大，再双击还原', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const grab = await workbench.grabPoint(target.cardId);
    await page.mouse.dblclick(grab.x, grab.y);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    expect((await workbench.canvas()).maximizedCardId).toBe(target.cardId);
    const maximizedGrab = await workbench.grabPoint(target.cardId);
    await page.mouse.dblclick(maximizedGrab.x, maximizedGrab.y);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
    expect(await workbench.rectOf(target.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('放大时按 Esc 还原', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(target.cardId, '放大').click();
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    await page.keyboard.press('Escape');
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
  });

  test('滚到半列的位置再放大，放大的卡照样正好铺满画布区', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const target = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(5.4 * colPx);
    await workbench.cardButton(target.cardId, '放大').click();
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    const area = await workbench.areaBox();
    await workbench.expectBox(workbench.card(target.cardId), {
      x: area.x + 8,
      y: area.y + 8,
      width: area.width - 16,
      height: area.height - 16,
    });
    await page.keyboard.press('Escape');
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    await workbench.expectCardAt(target.cardId, { col: 10, row: 0, w: 8, h: 6 });
  });

  test('同一时间一张画布上最多放大一张', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const second = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(first.cardId, '放大').click();
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-maximized', 'true');
    await workbench.dispatchCanvas('maximizeCard', { cardId: second.cardId });
    await expect(workbench.card(second.cardId)).toHaveAttribute('data-maximized', 'true');
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-maximized', 'false');
    await expect(page.locator('[data-card-id][data-maximized="true"]')).toHaveCount(1);
    expect((await workbench.canvas()).maximizedCardId).toBe(second.cardId);
  });
});

test.describe('卡片：关闭', () => {
  test('关闭卡片：卡里所有页签一起关，页签的模型一起销毁', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(DEMO.counter, { col: 0, row: 0, w: 8, h: 6 });
    const other = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    const secondTabId = await workbench.addTab(target.cardId, DEMO.counter);
    await expect.poll(async () => (await workbench.tab(secondTabId))?.status).toBe('ready');
    await workbench.cardButton(target.cardId, '关闭这张卡').click();
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect(workbench.card(target.cardId)).toHaveCount(0);
    expect(await workbench.tab(target.tabId)).toBeUndefined();
    expect(await workbench.tab(secondTabId)).toBeUndefined();
    expect(await workbench.rectOf(other.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
  });

  test('关闭卡片：有页签有未保存的改动时先确认，取消就什么都不关，确认才关', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 8 });
    await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    await workbench.card(target.cardId).getByRole('textbox', { name: '便签' }).fill('还没保存');
    const counterTabId = await workbench.addTab(target.cardId, DEMO.counter);
    await workbench.cardButton(target.cardId, '关闭这张卡').click();
    const dialog = page.getByRole('alertdialog', { name: '关闭有未保存改动的页签？' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('便签');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([target.tabId, counterTabId]);
    expect(await workbench.tabState(target.tabId)).toEqual({ draft: '还没保存', saved: '' });

    await workbench.cardButton(target.cardId, '关闭这张卡').click();
    await dialog.getByRole('button', { name: '关闭' }).click();
    await expect(workbench.card(target.cardId)).toHaveCount(0);
    expect(await workbench.tab(target.tabId)).toBeUndefined();
    expect(await workbench.tab(counterTabId)).toBeUndefined();
  });
});
