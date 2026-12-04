import { expect, test, type Locator } from '@playwright/test';
import { DEMO, WITHOUT_SCROLLING, WorkbenchPage, type CardStatus } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 放大的卡四周跟画布区边上留的空白，跟卡片之间的间距一样
const CARD_GAP_PX = 8;

/** 等一张卡在界面上和模型里都换成了 `status`。 */
async function expectStatus(
  workbench: WorkbenchPage,
  cardId: string,
  status: CardStatus,
): Promise<void> {
  await expect(workbench.card(cardId)).toHaveAttribute('data-status', status);
  expect((await workbench.cardState(cardId)).status).toBe(status);
}

/** 元素算出来的 z-index；`auto` 跟着文档顺序叠，按 0 算。 */
async function zIndexOf(locator: Locator): Promise<number> {
  const zIndex = await locator.evaluate((element) => getComputedStyle(element).zIndex);
  const parsed = Number.parseInt(zIndex, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

test.describe('卡片状态：标题栏的两个开关', () => {
  test('按「固定」或「悬浮」从普通变成那种状态，再按一下变回普通；按另一个直接换过去', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(DEMO.note, { col: 4, row: 2, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    await expectStatus(workbench, card.cardId, 'normal');

    await workbench.cardButton(card.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'pinned');
    await expect(workbench.cardButton(card.cardId, '取消固定')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(workbench.cardButton(card.cardId, '悬浮')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await workbench.cardButton(card.cardId, '取消固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'normal');
    await expect(workbench.cardButton(card.cardId, '固定')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    await workbench.cardButton(card.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'pinned');
    await workbench.cardButton(card.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'floating');
    await expect(workbench.cardButton(card.cardId, '取消悬浮')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(workbench.cardButton(card.cardId, '固定')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await workbench.cardButton(card.cardId, '取消悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'normal');
  });
});

test.describe('卡片状态：固定', () => {
  test('固定：卡定在它此刻在屏幕上的位置；之后横向滚动它一动不动，普通卡从它下面划过去、被它盖住', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.note, { col: 10, row: 0, w: 8, h: 6 });
    const left = await workbench.placeCard(DEMO.counter, { col: 0, row: 0, w: 8, h: 6 });
    const passing = await workbench.placeCard(DEMO.counter, { col: 30, row: 0, w: 8, h: 6 });
    const { colPx } = await workbench.cellSize();
    // 滚完立刻点固定：滚动位置要停下一会儿才记进模型，固定得按视口此刻看到的那一列换算
    await workbench.scrollTo(4 * colPx);
    const pinnedBox = await workbench.boxOf(workbench.card(pinned.cardId));
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'pinned');
    // 固定的卡按屏幕坐标记：画布第 10 列减去看到的第一列 4
    expect(await workbench.rectOf(pinned.cardId)).toEqual({ col: 6, row: 0, w: 8, h: 6 });
    await workbench.expectBox(workbench.card(pinned.cardId), pinnedBox);
    expect(await workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });

    // 再往右滚到第 24 列：第 30 列那张普通卡正好滑到固定卡底下
    await workbench.scrollTo(24 * colPx);
    await workbench.expectBox(workbench.card(pinned.cardId), pinnedBox);
    await workbench.expectBox(workbench.card(passing.cardId), pinnedBox);
    const center = await workbench.centerOf(workbench.card(pinned.cardId));
    expect(await workbench.cardIdAtPoint(center)).toBe(pinned.cardId);
    expect(await workbench.rectOf(passing.cardId)).toEqual({ col: 30, row: 0, w: 8, h: 6 });
  });

  test('取消固定：卡变回普通卡，落在它此刻在屏幕上对应的画布位置，之后跟着画布滚动', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.note, { col: 2, row: 4, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 24, row: 10, w: 6, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'pinned');
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(10 * colPx);
    // WebKit 的 scrollLeft 是整数像素，按列比
    await expect.poll(async () => Math.round((await workbench.scrollLeft()) / colPx)).toBe(10);
    const pinnedBox = await workbench.boxOf(workbench.card(pinned.cardId));
    await workbench.cardButton(pinned.cardId, '取消固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'normal');
    // 屏幕上第 2 列，加上看到的第一列 10，就是画布上的第 12 列
    expect(await workbench.rectOf(pinned.cardId)).toEqual({ col: 12, row: 4, w: 8, h: 6 });
    await workbench.expectBox(workbench.card(pinned.cardId), pinnedBox);
    await workbench.scrollTo(0);
    await workbench.expectCardAt(pinned.cardId, { col: 12, row: 4, w: 8, h: 6 });
  });

  test('取消固定时底下压着普通卡：把它向右挤开', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const under = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'pinned');
    // 普通卡挪到固定卡底下：两层各管各的，谁也不挤谁
    await workbench.dispatchCanvas('moveCard', {
      cardId: under.cardId,
      rect: { col: 2, row: 0, w: 8, h: 6 },
    });
    await workbench.expectCardAt(under.cardId, { col: 2, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(pinned.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    await workbench.cardButton(pinned.cardId, '取消固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'normal');
    expect(await workbench.rectOf(pinned.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(under.cardId)).toEqual({ col: 8, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(under.cardId, { col: 8, row: 0, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('固定的卡能拖动、缩放、加页签、关闭；拖动和缩放都按屏幕坐标算，跟画布滚到哪无关', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.note, { col: 4, row: 2, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'pinned');
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(6 * colPx);

    await workbench.dragCardBy(pinned.cardId, { cols: 3, rows: 1 });
    await expect
      .poll(() => workbench.rectOf(pinned.cardId))
      .toEqual({ col: 7, row: 3, w: 8, h: 6 });
    await expectStatus(workbench, pinned.cardId, 'pinned');
    await workbench.expectCardAt(pinned.cardId, { col: 7, row: 3, w: 8, h: 6 }, 'pinned');

    const east = await workbench.centerOf(workbench.resizeHandle(pinned.cardId, 'e'));
    await workbench.drag(east, { x: east.x + 2 * colPx, y: east.y });
    await expect
      .poll(() => workbench.rectOf(pinned.cardId))
      .toEqual({ col: 7, row: 3, w: 10, h: 6 });
    await workbench.expectCardAt(pinned.cardId, { col: 7, row: 3, w: 10, h: 6 }, 'pinned');

    await workbench.cardButton(pinned.cardId, '加一个页签').click(WITHOUT_SCROLLING);
    await page.getByRole('menu').getByRole('menuitem', { name: '计数器' }).click();
    await expect.poll(async () => (await workbench.tabIdsOf(pinned.cardId)).length).toBe(2);
    await workbench.cardButton(pinned.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.card(pinned.cardId)).toHaveCount(0);
  });
});

test.describe('卡片状态：悬浮', () => {
  test('悬浮：卡脱离网格、留在屏幕上原来的地方；拖到哪就停在哪，按像素算，不吸附格子', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const floating = await workbench.placeCard(DEMO.note, { col: 4, row: 2, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    const before = await workbench.boxOf(workbench.card(floating.cardId));
    await workbench.cardButton(floating.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, floating.cardId, 'floating');
    // 悬浮的卡只有画布区里的比例，不再带着网格矩形
    expect(Object.keys(await workbench.cardState(floating.cardId))).not.toContain('rect');
    await workbench.expectBox(workbench.card(floating.cardId), before);

    // 挪一段离格线很远的距离：吸附了的话会差出十几像素
    const offset = { x: 55, y: 17 };
    const grab = await workbench.grabPoint(floating.cardId);
    await workbench.drag(grab, { x: grab.x + offset.x, y: grab.y + offset.y });
    await workbench.expectBox(workbench.card(floating.cardId), {
      ...before,
      x: before.x + offset.x,
      y: before.y + offset.y,
    });
    const box = await workbench.floatBoxOf(floating.cardId);
    await workbench.expectBox(workbench.card(floating.cardId), () => workbench.floatScreenBox(box));
  });

  test('取消悬浮：卡吸附到最近的格子变回普通卡；那里压着普通卡就把它向右挤开', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const floating = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const blocker = await workbench.placeCard(DEMO.counter, { col: 12, row: 0, w: 8, h: 6 });
    await workbench.cardButton(floating.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, floating.cardId, 'floating');
    // 往右拖 10 列多一点、往下一行多几像素：最近的格子是第 10 列第 1 行。
    // 指针落在右边那张卡的卡身上，不在标题栏上，所以不会并进去
    const { colPx, rowPx } = await workbench.cellSize();
    const grab = await workbench.grabPoint(floating.cardId);
    await workbench.drag(grab, { x: grab.x + 10 * colPx + 9, y: grab.y + rowPx + 5 });
    await workbench.cardButton(floating.cardId, '取消悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, floating.cardId, 'normal');
    expect(await workbench.rectOf(floating.cardId)).toEqual({ col: 10, row: 1, w: 8, h: 6 });
    expect(await workbench.rectOf(blocker.cardId)).toEqual({ col: 18, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(floating.cardId, { col: 10, row: 1, w: 8, h: 6 });
    await workbench.expectCardAt(blocker.cardId, { col: 18, row: 0, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('换状态时卡是滑过去的：取消悬浮、固定、取消固定都起位置过渡，不是在新的一层里瞬移', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(DEMO.note, { col: 2, row: 2, w: 8, h: 6 });
    await workbench.cardButton(card.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'floating');
    // 挪到格子之间的地方：取消悬浮时要吸到最近的格子，在屏幕上真的要挪
    const { colPx, rowPx } = await workbench.cellSize();
    const grab = await workbench.grabPoint(card.cardId);
    await workbench.drag(grab, { x: grab.x + 3 * colPx + 9, y: grab.y + rowPx + 7 });
    await workbench.recordTransitions();
    await workbench.cardButton(card.cardId, '取消悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'normal');
    await expect.poll(() => workbench.transitionsOf(card.cardId)).toContain('left');

    // 画布滚到半列多的地方：固定、取消固定时卡要对齐到另一套格子，同样要挪一点
    await workbench.expectCardAt(card.cardId, await workbench.rectOf(card.cardId));
    await workbench.scrollTo(colPx * 1.4);
    await workbench.recordTransitions();
    await workbench.cardButton(card.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'pinned');
    await expect.poll(() => workbench.transitionsOf(card.cardId)).toContain('left');
    await workbench.recordTransitions();
    await workbench.cardButton(card.cardId, '取消固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, card.cardId, 'normal');
    await expect.poll(() => workbench.transitionsOf(card.cardId)).toContain('left');
  });

  test('悬浮的卡能按像素缩放、加页签、关闭', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const floating = await workbench.placeCard(DEMO.note, { col: 4, row: 2, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    await workbench.cardButton(floating.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, floating.cardId, 'floating');
    const before = await workbench.boxOf(workbench.card(floating.cardId));
    const east = await workbench.centerOf(workbench.resizeHandle(floating.cardId, 'e'));
    // 把手的中心在卡右边往外半个像素：右边落在指针上，比原来宽出 55.5 像素，不吸附到格线
    const widening = 55;
    await workbench.drag(east, { x: east.x + widening, y: east.y });
    await workbench.expectBox(workbench.card(floating.cardId), {
      ...before,
      width: east.x + widening - before.x,
    });
    const box = await workbench.floatBoxOf(floating.cardId);
    await workbench.expectBox(workbench.card(floating.cardId), () => workbench.floatScreenBox(box));

    await workbench.cardButton(floating.cardId, '加一个页签').click(WITHOUT_SCROLLING);
    await page.getByRole('menu').getByRole('menuitem', { name: '计数器' }).click();
    await expect.poll(async () => (await workbench.tabIdsOf(floating.cardId)).length).toBe(2);
    await workbench.cardButton(floating.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.card(floating.cardId)).toHaveCount(0);
  });
});

test.describe('卡片状态：谁盖住谁', () => {
  test('互相压住时悬浮的盖住固定的和普通的，固定的盖住普通的；悬浮的卡压着别人也不挤', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    // 画布没滚，普通卡的格子就是屏幕上的格子：固定卡占第 8～19 列、第 0～7 行，
    // 普通卡占第 0～11 列、第 4～11 行，悬浮卡挪到第 4～11 列、第 6～13 行
    const pinned = await workbench.placeCard(DEMO.note, { col: 8, row: 0, w: 12, h: 8 });
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'pinned');
    const normal = await workbench.placeCard(DEMO.counter, { col: 0, row: 4, w: 12, h: 8 });
    const floating = await workbench.placeCard(DEMO.counter, { col: 24, row: 0, w: 8, h: 8 });
    await workbench.cardButton(floating.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, floating.cardId, 'floating');
    const from = await workbench.boxOf(workbench.card(floating.cardId));
    const to = await workbench.screenBoxOf({ col: 4, row: 6, w: 8, h: 8 });
    const grab = await workbench.grabPoint(floating.cardId);
    await workbench.drag(grab, { x: grab.x + to.x - from.x, y: grab.y + to.y - from.y });
    await workbench.expectBox(workbench.card(floating.cardId), to);

    const topCardAt = async (cell: { col: number; row: number }): Promise<string | null> =>
      workbench.cardIdAtPoint(await workbench.cellCenter(cell));
    // 只有普通卡、只有固定卡的地方各是它自己
    expect(await topCardAt({ col: 1, row: 10 })).toBe(normal.cardId);
    expect(await topCardAt({ col: 16, row: 2 })).toBe(pinned.cardId);
    // 固定卡压着普通卡
    expect(await topCardAt({ col: 10, row: 5 })).toBe(pinned.cardId);
    // 悬浮卡压着普通卡、压着固定卡、三张叠在一起
    expect(await topCardAt({ col: 6, row: 10 })).toBe(floating.cardId);
    expect(await topCardAt({ col: 10, row: 7 })).toBe(floating.cardId);
    // 叠在一起谁也没挤谁
    expect(await workbench.rectOf(normal.cardId)).toEqual({ col: 0, row: 4, w: 12, h: 8 });
    expect(await workbench.rectOf(pinned.cardId)).toEqual({ col: 8, row: 0, w: 12, h: 8 });
  });

  test('固定的卡和悬浮的卡不参与挤占：普通卡压上去不挤开它们，固定的卡压在普通卡上也不挤开普通卡', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const second = await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    const pinned = await workbench.placeCard(DEMO.note, { col: 10, row: 6, w: 8, h: 8 });
    const floating = await workbench.placeCard(DEMO.counter, { col: 24, row: 8, w: 6, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'pinned');
    await workbench.cardButton(floating.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, floating.cardId, 'floating');
    const floatBox = await workbench.floatBoxOf(floating.cardId);

    // 普通卡的身子压到固定卡上（指针在固定卡外面：固定卡在上层，指针落在它身上就放不下）
    await workbench.dragCardBy(first.cardId, { cols: 6, rows: 2 });
    await expect.poll(() => workbench.rectOf(first.cardId)).toEqual({ col: 6, row: 2, w: 8, h: 6 });
    expect(await workbench.rectOf(pinned.cardId)).toEqual({ col: 10, row: 6, w: 8, h: 8 });

    // 固定卡拖到普通卡身上
    await workbench.dragCardBy(pinned.cardId, { cols: 10, rows: -5 });
    await expect
      .poll(() => workbench.rectOf(pinned.cardId))
      .toEqual({ col: 20, row: 1, w: 8, h: 8 });
    expect(await workbench.rectOf(second.cardId)).toEqual({ col: 20, row: 0, w: 8, h: 6 });

    // 普通卡的身子伸到悬浮卡底下（指针在悬浮卡和固定卡外面）
    await workbench.dragCardBy(second.cardId, { cols: -2, rows: 9 });
    await expect
      .poll(() => workbench.rectOf(second.cardId))
      .toEqual({ col: 18, row: 9, w: 8, h: 6 });
    expect(await workbench.floatBoxOf(floating.cardId)).toEqual(floatBox);
    await workbench.expectNoOverlap();
  });

  test('放大的卡盖住所有人：普通卡放大后，固定的卡和悬浮的卡都在它下面', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const normal = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const pinned = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const floating = await workbench.placeCard(DEMO.counter, { col: 20, row: 0, w: 8, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, pinned.cardId, 'pinned');
    await workbench.cardButton(floating.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expectStatus(workbench, floating.cardId, 'floating');
    await workbench.cardButton(normal.cardId, '放大').click(WITHOUT_SCROLLING);
    await expect(workbench.card(normal.cardId)).toHaveAttribute('data-maximized', 'true');
    // 普通卡那一层整个抬到最上面；等放大的过渡停下，它铺满整个画布区
    await expect(workbench.viewport).toHaveAttribute('data-raised', 'true');
    const area = await workbench.areaBox();
    await workbench.expectBox(workbench.card(normal.cardId), {
      x: area.x + CARD_GAP_PX,
      y: area.y + CARD_GAP_PX,
      width: area.width - CARD_GAP_PX * 2,
      height: area.height - CARD_GAP_PX * 2,
    });
    for (const covered of [pinned.cardId, floating.cardId]) {
      const center = await workbench.centerOf(workbench.card(covered));
      expect(await workbench.cardIdAtPoint(center)).toBe(normal.cardId);
    }
    await workbench.cardButton(normal.cardId, '还原').click(WITHOUT_SCROLLING);
    await expect(workbench.viewport).toHaveAttribute('data-raised', 'false');
    const floatingCenter = await workbench.centerOf(workbench.card(floating.cardId));
    await expect.poll(() => workbench.cardIdAtPoint(floatingCenter)).toBe(floating.cardId);
  });

  test('正在被拖动的卡在拖动期间浮在同一层的卡上面，但不跑出自己那一层；松手后回到原来的层级', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const dragged = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const other = await workbench.placeCard(DEMO.counter, { col: 10, row: 0, w: 8, h: 6 });
    const draggedCard = workbench.card(dragged.cardId);
    const otherCard = workbench.card(other.cardId);
    expect(await zIndexOf(draggedCard)).toBe(await zIndexOf(otherCard));
    const grab = await workbench.grabPoint(dragged.cardId);
    const { colPx } = await workbench.cellSize();
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x + 2 * colPx, grab.y, { steps: 4 });
    await expect(draggedCard).toHaveAttribute('data-lifted', 'true');
    expect(await zIndexOf(draggedCard)).toBeGreaterThan(await zIndexOf(otherCard));
    // 还在普通卡那一层的容器里：层级在容器之间比，被拖的普通卡不会盖到固定卡上面去
    await expect(workbench.viewport.locator(`[data-card-id="${dragged.cardId}"]`)).toHaveCount(1);
    await page.mouse.up();
    await expect(draggedCard).toHaveAttribute('data-lifted', 'false');
    expect(await zIndexOf(draggedCard)).toBe(await zIndexOf(otherCard));
  });
});
