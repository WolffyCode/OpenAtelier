import { expect, test } from '@playwright/test';
import { CARDS, CARD_GRID_NAMES, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 卡片夹具的默认大小都是 8 列 × 8 行；最小尺寸 4 × 3
const SETTLE_FRAMES = 30;
// 卡摆在小数像素上，逐帧量到的左边缘跟算出来的差不到一个多像素
const FRAME_TOLERANCE_PX = 1.5;

/**
 * 拖着卡松手前指针该挪到的横坐标，让卡的左上角正对整列，以及那一列是第几列；`scrolled` 是拖动中画布滚过的距离。
 * 直接拿任意一点算期望的列不稳：WebKit 把指针坐标截成整数（实测 100.6 → 100），
 * 正好落在半列附近时，差一个像素界面就吸到了隔壁那列。
 */
async function wholeColumnLanding(
  workbench: WorkbenchPage,
  drag: { readonly grabX: number; readonly fromCol: number; readonly scrolled: number },
): Promise<{ x: number; col: number }> {
  const { colPx } = await workbench.cellSize();
  const area = await workbench.areaBox();
  const centerX = area.x + area.width / 2;
  const col = Math.round(drag.fromCol + (centerX - drag.grabX + drag.scrolled) / colPx);
  return { x: drag.grabX + (col - drag.fromCol) * colPx - drag.scrolled, col };
}

test.describe('卡片：右键新增', () => {
  test('右键画布空白处只有「新增卡片」：点了出一张 8 × 8 的空白卡，宫格里列出已登记的卡片类型，点一格它就变成那种卡片', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const point = await workbench.cellCenter({ col: 5, row: 5 });
    await workbench.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: '新增卡片' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText(['新增卡片']);
    await menu.getByRole('menuitem', { name: '新增卡片' }).click(WITHOUT_SCROLLING);
    await expect(menu).toBeHidden();
    const { cards } = await workbench.canvas();
    expect(cards).toHaveLength(1);
    const [blank] = cards;
    if (blank === undefined) {
      throw new Error('没有新建出卡片');
    }
    expect(blank.tabs).toEqual([{ id: blank.activeTabId, kind: 'blank' }]);
    expect(await workbench.rectOf(blank.id)).toMatchObject({ w: 8, h: 8 });
    await expect(workbench.header(blank.id)).toContainText('新页签');
    await expect(workbench.cardTypeGrid(blank.id).getByRole('button')).toHaveText(CARD_GRID_NAMES);
    await workbench.chooseCardType(blank.id, '计数器');
    expect((await workbench.cardState(blank.id)).tabs).toEqual([
      { id: blank.activeTabId, kind: 'content', component: CARDS.counter, params: {} },
    ]);
    expect(await workbench.rectOf(blank.id)).toMatchObject({ w: 8, h: 8 });
    await expect(page.getByRole('status', { name: '计数器' })).toHaveText('0');
  });

  test('右键新建：新卡的左上角落在右键点的那一格，按卡片类型的默认大小往右下长；没压住的卡不动', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const right = await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    const cardId = await workbench.createCardByRightClick({ col: 10, row: 2 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 10, row: 2, w: 8, h: 8 });
    await workbench.expectCardAt(cardId, { col: 10, row: 2, w: 8, h: 8 });
    expect(await workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(right.cardId)).toEqual({ col: 20, row: 0, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('宫格里选了类型：刚新增的空白卡按这种卡想要的大小摆，底边放不下往上挪、压住的卡向右让开；调过大小的空白卡不变（需求 0153）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const neighbor = await workbench.placeCard(CARDS.note, { col: 14, row: 0, w: 8, h: 6 });
    // 网页想要 9 × 8：从第 6 列长到第 15 列，压住右边那张；链接想要 6 × 9：落在第 10 行放不下，往上挪到第 7 行
    const web = await workbench.createCardByRightClick({ col: 6, row: 2 }, '网页');
    await workbench.expectCardAt(web, { col: 6, row: 2, w: 9, h: 8 });
    expect(await workbench.rectOf(neighbor.cardId)).toEqual({ col: 15, row: 0, w: 8, h: 6 });
    const links = await workbench.createCardByRightClick({ col: 0, row: 10 }, '链接');
    await workbench.expectCardAt(links, { col: 0, row: 7, w: 6, h: 9 });
    await workbench.expectNoOverlap();
    const resized = { col: 26, row: 0, w: 10, h: 8 };
    const blank = await workbench.createBlankCardByRightClick({ col: 26, row: 0 });
    await workbench.dispatchCanvas('resizeCard', { cardId: blank, rect: resized });
    await workbench.chooseCardType(blank, '链接');
    await workbench.expectCardAt(blank, resized);
  });

  test('⇧⌘D 插在一张卡下面的空白卡，选了类型不往上挪：上面那张卡不动，新卡只长到画布底（需求 0153）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const above = { col: 0, row: 0, w: 8, h: 8 };
    const note = await workbench.placeCard(CARDS.note, above);
    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await page.keyboard.press('Meta+Shift+D');
    await expect.poll(async () => (await workbench.canvas()).cards.length).toBe(2);
    const blank = (await workbench.canvas()).cards.find((each) => each.id !== note.cardId);
    if (blank === undefined) {
      throw new Error('⇧⌘D 没有插出空白卡');
    }
    expect(await workbench.rectOf(blank.id)).toEqual({ col: 0, row: 8, w: 8, h: 8 });
    // 链接想要 6 × 9：往上挪一行就压到便签，所以不挪，高只到画布底的 8 行
    await workbench.chooseCardType(blank.id, '链接');
    await workbench.expectCardAt(blank.id, { col: 0, row: 8, w: 6, h: 8 });
    await workbench.expectCardAt(note.cardId, above);
  });

  test('右键新建：底边放不下时整张卡往上挪，不越出画布', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const cardId = await workbench.createCardByRightClick({ col: 10, row: 12 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 10, row: 8, w: 8, h: 8 });
    await workbench.expectCardAt(cardId, { col: 10, row: 8, w: 8, h: 8 });
  });

  test('右键新建：新卡压住的卡向右让开，刚好让到不重叠，连锁让下去', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(CARDS.note, { col: 4, row: 0, w: 8, h: 6 });
    const second = await workbench.placeCard(CARDS.counter, { col: 12, row: 0, w: 8, h: 6 });
    const below = await workbench.placeCard(CARDS.counter, { col: 0, row: 10, w: 4, h: 4 });
    const cardId = await workbench.createCardByRightClick({ col: 2, row: 0 }, '计数器');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 2, row: 0, w: 8, h: 8 });
    // 新卡占到第 10 列，第一张让到第 10 列；它又压住第二张，第二张让到第 18 列
    expect(await workbench.rectOf(first.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(second.cardId)).toEqual({ col: 18, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(below.cardId)).toEqual({ col: 0, row: 10, w: 4, h: 4 });
    await workbench.expectCardAt(first.cardId, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(second.cardId, { col: 18, row: 0, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  // 以后跳转时新开卡片走的是这条路：没有右键点的那一格，就在这一屏里找空位，不挤别人
  test('没给落点的新建：也按默认大小 8 × 8，空画布上不铺满这一屏；有卡时在这一屏里找空位', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.createCard(CARDS.note);
    expect(await workbench.rectOf(first.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 8 });
    await workbench.expectCardAt(first.cardId, { col: 0, row: 0, w: 8, h: 8 });
    const second = await workbench.createCard(CARDS.counter);
    expect(await workbench.rectOf(second.cardId)).toEqual({ col: 0, row: 8, w: 8, h: 8 });
    expect(await workbench.rectOf(first.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 8 });
    await workbench.expectNoOverlap();
  });

  test('右键点在卡片上不弹「新增卡片」', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench
      .card(note.cardId)
      .getByRole('textbox')
      .click({ ...WITHOUT_SCROLLING, button: 'right' });
    await expect(page.getByRole('menu', { name: '新增卡片' })).toHaveCount(0);
  });
});

test.describe('卡片：移动和挤占', () => {
  test('拖标题栏：移动不到 4 像素不算拖；拖动中显示落点预览，松手挪到落点', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const counter = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    const card = workbench.card(counter.cardId);
    const grab = await workbench.grabPoint(counter.cardId);
    await workbench.mouse.move(grab.x, grab.y);
    await workbench.mouse.down();
    await workbench.mouse.move(grab.x + 3, grab.y);
    await expect(card).toHaveAttribute('data-lifted', 'false');
    await expect(workbench.dropPreview).toHaveCount(0);
    await workbench.mouse.up();
    expect(await workbench.rectOf(counter.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });

    const { colPx, rowPx } = await workbench.cellSize();
    await workbench.mouse.move(grab.x, grab.y);
    await workbench.mouse.down();
    await workbench.mouse.move(grab.x + 3 * colPx, grab.y + 2 * rowPx, { steps: 6 });
    await expect(card).toHaveAttribute('data-lifted', 'true');
    await workbench.expectBox(workbench.dropPreview, () =>
      workbench.screenBoxOf({ col: 13, row: 2, w: 8, h: 6 }),
    );
    // 拖动中只改 transform，模型还没变
    expect(await workbench.rectOf(counter.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    await workbench.mouse.up();
    await expect(workbench.dropPreview).toHaveCount(0);
    expect(await workbench.rectOf(counter.cardId)).toEqual({ col: 13, row: 2, w: 8, h: 6 });
    await workbench.expectCardAt(counter.cardId, { col: 13, row: 2, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('插到一张卡右边那道缝：缝亮成一整条，让位的卡跟着拖动、动着挪过去，松手才写进模型', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const moving = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const middle = await workbench.placeCard(CARDS.counter, { col: 9, row: 0, w: 8, h: 6 });
    const right = await workbench.placeCard(CARDS.counter, { col: 18, row: 0, w: 8, h: 6 });
    const below = await workbench.placeCard(CARDS.counter, { col: 0, row: 8, w: 8, h: 6 });
    await workbench.recordTransitions();
    const grab = await workbench.grabPoint(moving.cardId);
    // 插到中间那张右边：放在第 17 列，压到右边那张，它往右让到第 25 列
    const seam = await workbench.seamPoint(middle.cardId, 'right');
    await workbench.liftAndMoveTo(grab, seam);
    await expect(workbench.activeSeam).toHaveAttribute(
      'data-active-seam',
      `${middle.cardId}:right`,
    );
    // 还没松手：右边那张先在界面上让到第 25 列，模型里还在第 18 列
    await workbench.expectCardAt(right.cardId, { col: 25, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(right.cardId)).toEqual({ col: 18, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(moving.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    // 让位的卡是过渡过去的；被拖的那张位置跟着指针走，不加过渡（拿起时缩小那一下是过渡过去的）
    expect(await workbench.transitionsOf(right.cardId)).toContain('left');
    const movingTransitions = await workbench.transitionsOf(moving.cardId);
    expect(movingTransitions).not.toContain('left');
    expect(movingTransitions).not.toContain('translate');
    await workbench.mouse.up();
    await expect
      .poll(() => workbench.rectOf(moving.cardId))
      .toEqual({ col: 17, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(right.cardId)).toEqual({ col: 25, row: 0, w: 8, h: 6 });
    // 目标卡和别的排的卡都不动
    expect(await workbench.rectOf(middle.cardId)).toEqual({ col: 9, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(below.cardId)).toEqual({ col: 0, row: 8, w: 8, h: 6 });
    await workbench.expectCardAt(moving.cardId, { col: 17, row: 0, w: 8, h: 6 });
    await expect(workbench.activeSeam).toHaveCount(0);
    await workbench.expectNoOverlap();
  });

  test('第一排第二张插到第二排第一张前面：第二排往右让，第一排后面的往左补上', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const size = { w: 8, h: 6 };
    const a = await workbench.placeCard(CARDS.note, { col: 0, row: 0, ...size });
    const b = await workbench.placeCard(CARDS.note, { col: 8, row: 0, ...size });
    const c = await workbench.placeCard(CARDS.note, { col: 16, row: 0, ...size });
    const d = await workbench.placeCard(CARDS.note, { col: 24, row: 0, ...size });
    const e = await workbench.placeCard(CARDS.counter, { col: 0, row: 8, ...size });
    const f = await workbench.placeCard(CARDS.counter, { col: 8, row: 8, ...size });
    const g = await workbench.placeCard(CARDS.counter, { col: 16, row: 8, ...size });
    const grab = await workbench.grabPoint(b.cardId);
    const seam = await workbench.seamPoint(e.cardId, 'left');
    await workbench.liftAndMoveTo(grab, seam);
    await expect(workbench.activeSeam).toHaveAttribute('data-active-seam', `${e.cardId}:left`);
    await workbench.expectCardAt(c.cardId, { col: 8, row: 0, ...size });
    await workbench.expectCardAt(e.cardId, { col: 8, row: 8, ...size });
    await workbench.mouse.up();
    await expect.poll(() => workbench.rectOf(b.cardId)).toEqual({ col: 0, row: 8, ...size });
    const rectsAfter = await Promise.all(
      [a, c, d, e, f, g].map((card) => workbench.rectOf(card.cardId)),
    );
    expect(rectsAfter.map((rect) => `${String(rect.col)},${String(rect.row)}`)).toEqual([
      '0,0',
      '8,0',
      '16,0',
      '8,8',
      '16,8',
      '24,8',
    ]);
    await workbench.expectNoOverlap();
  });

  test('一列上下两张：下面那张拖到上面那张顶上的缝里，两张换位', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const upper = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const lower = await workbench.placeCard(CARDS.counter, { col: 0, row: 6, w: 8, h: 6 });
    const grab = await workbench.grabPoint(lower.cardId);
    const seam = await workbench.seamPoint(upper.cardId, 'top');
    await workbench.liftAndMoveTo(grab, seam);
    await expect(workbench.activeSeam).toHaveAttribute('data-active-seam', `${upper.cardId}:top`);
    await workbench.mouse.up();
    await expect.poll(() => workbench.rectOf(lower.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(upper.cardId)).toEqual({ col: 0, row: 6, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('拖动中按 Esc 取消：让位的卡全部回到原位，模型不变', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const moving = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const middle = await workbench.placeCard(CARDS.counter, { col: 9, row: 0, w: 8, h: 6 });
    const right = await workbench.placeCard(CARDS.counter, { col: 18, row: 0, w: 8, h: 6 });
    const grab = await workbench.grabPoint(moving.cardId);
    const seam = await workbench.seamPoint(middle.cardId, 'right');
    await workbench.liftAndMoveTo(grab, seam);
    await workbench.expectCardAt(right.cardId, { col: 25, row: 0, w: 8, h: 6 });
    await page.keyboard.press('Escape');
    await workbench.expectCardAt(moving.cardId, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(middle.cardId, { col: 9, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(right.cardId, { col: 18, row: 0, w: 8, h: 6 });
    await workbench.mouse.up();
    expect(await workbench.rectOf(moving.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(middle.cardId)).toEqual({ col: 9, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(right.cardId)).toEqual({ col: 18, row: 0, w: 8, h: 6 });
    await expect(workbench.dropPreview).toHaveCount(0);
  });

  // 逐帧实测（Chromium）：卡从第 3 列拖到第 7 列，拖动中卡框左边缘跟着指针在 327 像素；松手那一帧
  // 跳回拿起时的 174 像素，再用 0.2 秒滑回 327 像素。放下时改 left 和撤掉 data-lifted（恢复过渡）
  // 落在同一次样式计算里，过渡就从拿起时的 left 开始了
  // 卡要小到拿起来不缩小（300 × 220 以内，需求 0014），拖动中卡框才正好落在落点框上
  test('松手后卡直接停在落点，不先闪回拿起时的位置', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.counter, { col: 3, row: 3, w: 8, h: 5 });
    await workbench.placeCard(CARDS.note, { col: 20, row: 0, w: 8, h: 6 });
    const landedRect = { col: 7, row: 3, w: 8, h: 5 };
    const grab = await workbench.grabPoint(card.cardId);
    const { colPx } = await workbench.cellSize();
    await workbench.mouse.move(grab.x, grab.y);
    await workbench.mouse.down();
    await workbench.mouse.move(grab.x + 4 * colPx, grab.y, { steps: 6 });
    await workbench.expectBox(workbench.dropPreview, () => workbench.screenBoxOf(landedRect));
    const landed = await workbench.screenBoxOf(landedRect);
    await workbench.expectBox(workbench.card(card.cardId), landed);
    await workbench.recordCardFrames(card.cardId);
    await workbench.mouse.up();
    // 卡片的过渡是 0.2 秒，记 30 帧（60 Hz 下半秒）足够把松手后的每一帧都看到
    const lefts = await workbench.recordedCardFrames(SETTLE_FRAMES);
    const farthest = Math.max(...lefts.map((left) => Math.abs(left - landed.x)));
    expect(farthest, `松手后各帧的左边缘：${lefts.map(Math.round).join(', ')}`).toBeLessThan(
      FRAME_TOLERANCE_PX,
    );
    expect(await workbench.rectOf(card.cardId)).toEqual(landedRect);
  });

  test('移动：拖到画布区右边缘停留约半秒，画布自动往右滚', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const counter = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 6, h: 6 });
    const area = await workbench.areaBox();
    const grab = await workbench.grabPoint(counter.cardId);
    await workbench.recordEdgeScroll();
    await workbench.mouse.move(grab.x, grab.y);
    await workbench.mouse.down();
    await workbench.mouse.move(area.x + area.width - 10, grab.y, { steps: 8 });
    // 刚到边缘时还不滚：要先停留一会儿，免得拖着经过边缘时画布乱跑
    expect(await workbench.edgeScrollDelay()).toBeGreaterThanOrEqual(400);
    // 指针回到画布区中间，等自动滚动停下，再挪到正对整列的地方松手：落点按指针移动的距离加上画布滚过的距离算
    await workbench.mouse.move(area.x + area.width / 2, grab.y, { steps: 4 });
    const scrollLeft = await workbench.settledScrollLeft();
    const landing = await wholeColumnLanding(workbench, {
      grabX: grab.x,
      fromCol: 10,
      scrolled: scrollLeft,
    });
    await workbench.mouse.move(landing.x, grab.y);
    await workbench.mouse.up();
    expect(await workbench.scrollLeft()).toBe(scrollLeft);
    await expect
      .poll(() => workbench.rectOf(counter.cardId))
      .toEqual({ col: landing.col, row: 0, w: 6, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('移动：拖到画布区左边缘停留约半秒，画布自动往左滚', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const counter = await workbench.placeCard(CARDS.counter, { col: 40, row: 0, w: 6, h: 6 });
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(20 * colPx);
    const startScroll = await workbench.settledScrollLeft();
    const area = await workbench.areaBox();
    const grab = await workbench.grabPoint(counter.cardId);
    await workbench.recordEdgeScroll();
    await workbench.mouse.move(grab.x, grab.y);
    await workbench.mouse.down();
    await workbench.mouse.move(area.x + 10, grab.y, { steps: 8 });
    expect(await workbench.edgeScrollDelay()).toBeGreaterThanOrEqual(400);
    expect(await workbench.scrollLeft()).toBeLessThan(startScroll);
    await workbench.mouse.move(area.x + area.width / 2, grab.y, { steps: 4 });
    const scrollLeft = await workbench.settledScrollLeft();
    const landing = await wholeColumnLanding(workbench, {
      grabX: grab.x,
      fromCol: 40,
      scrolled: scrollLeft - startScroll,
    });
    await workbench.mouse.move(landing.x, grab.y);
    await workbench.mouse.up();
    await expect
      .poll(() => workbench.rectOf(counter.cardId))
      .toEqual({ col: landing.col, row: 0, w: 6, h: 6 });
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：不重叠', () => {
  test('新建、移动、缩放、拖出页签、换状态、合并之后，普通卡之间、固定卡之间都不重叠', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 8 });
    const second = await workbench.placeCard(CARDS.counter, { col: 9, row: 0, w: 8, h: 8 });
    // 右键点在空白处，新卡紧贴着已有的卡
    const third = await workbench.createCardByRightClick({ col: 17, row: 2 }, '计数器');
    await workbench.expectNoOverlap();
    // 拖到压住别的卡的地方：压住的卡让开
    await workbench.dragCardBy(third, { cols: -4, rows: 0 });
    await workbench.expectNoOverlap();
    // 往邻居那边缩放：停在邻居边上
    const handle = await workbench.centerOf(workbench.resizeHandle(first.cardId, 'e'));
    await workbench.drag(handle, await workbench.gridPoint({ col: 14, row: 4 }));
    await workbench.expectNoOverlap();
    // 拖出页签变新卡
    const extraTabId = await workbench.addTab(second.cardId, CARDS.note);
    await workbench.drag(
      await workbench.centerOf(workbench.tabButton(extraTabId)),
      await workbench.cellCenter({ col: 1, row: 10 }),
    );
    await expect.poll(() => workbench.cardIdOfTab(extraTabId)).not.toBe(second.cardId);
    await workbench.expectNoOverlap();
    // 固定、悬浮、再变回普通：回到网格时压住谁就把谁挤开
    await workbench.cardButton(first.cardId, '固定').click(WITHOUT_SCROLLING);
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-status', 'pinned');
    await workbench.cardButton(second.cardId, '悬浮').click(WITHOUT_SCROLLING);
    await expect(workbench.card(second.cardId)).toHaveAttribute('data-status', 'floating');
    await workbench.expectNoOverlap();
    await workbench.cardButton(second.cardId, '取消悬浮').click(WITHOUT_SCROLLING);
    await expect(workbench.card(second.cardId)).toHaveAttribute('data-status', 'normal');
    await workbench.cardButton(first.cardId, '取消固定').click(WITHOUT_SCROLLING);
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-status', 'normal');
    await workbench.expectNoOverlap();
    // 整张卡合并
    await workbench.mergeCardInto(third, first.cardId);
    await expect(workbench.card(third)).toHaveCount(0);
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：合并还是插进去', () => {
  // 这条盯的是「让开的卡并得进去」：指针先停在目标卡左边那道缝上（目标卡让开），再走到让开以后的目标卡中间，
  // 目标卡留在让开的位置染绿，不滑回来（需求 0014）；松手后才回到原处
  test('先停在缝上看到插进去，再走到让开以后的卡中间停一下变成合并；松手后页签都挪过去，被拖的卡消失', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const targetRect = { col: 0, row: 0, w: 10, h: 6 };
    const target = await workbench.placeCard(CARDS.counter, targetRect);
    const source = await workbench.placeCard(CARDS.note, { col: 12, row: 0, w: 10, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 0, row: 8, w: 6, h: 6 });
    const secondTabId = await workbench.addTab(source.cardId, CARDS.counter);
    await workbench.dispatchTab(secondTabId, 'increment', {});
    // 被拖的卡当前页签切回便签：合并后目标卡的当前页签要变成它
    await workbench.dispatchCanvas('activateTab', { tabId: source.tabId });
    const grab = await workbench.grabPoint(source.cardId);
    const seam = await workbench.seamPoint(target.cardId, 'left');
    // 先停在左边那道缝上：目标卡左边没地方，被拖的卡占它的位置，它往右让到第 10 列
    await workbench.liftAndMoveTo(grab, seam);
    await expect(workbench.dropPreview).toHaveCount(1);
    const movedAside = { col: 10, row: 0, w: 10, h: 6 };
    await workbench.expectCardAt(target.cardId, movedAside);
    // 再走到让开以后的目标卡中间：它留在让开的位置染绿，指针上方的圈走满
    const middle = await workbench.pointInCard(target.cardId, { fromEdge: 'left', depth: 0.5 });
    await workbench.mouse.move(middle.x, middle.y, { steps: 4 });
    await workbench.expectMergeReady(target.cardId);
    await expect(workbench.mergeBadge).toHaveAttribute('data-merge-badge', 'ready');
    await expect(workbench.mergeBadge).toContainText('松手并成页签');
    await workbench.expectCardAt(target.cardId, movedAside);
    await expect(workbench.dropPreview).toHaveCount(0);
    await workbench.mouse.up();
    await expect(workbench.card(source.cardId)).toHaveCount(0);
    const merged = await workbench.cardState(target.cardId);
    expect(merged.tabs.map((tab) => tab.id)).toEqual([target.tabId, source.tabId, secondTabId]);
    expect(merged.activeTabId).toBe(source.tabId);
    expect(await workbench.rectOf(target.cardId)).toEqual(targetRect);
    await expect(workbench.tabButton(source.tabId)).toHaveAttribute('aria-selected', 'true');
    expect(await workbench.tabState(secondTabId)).toEqual({ count: 1 });
    await workbench.expectNoOverlap();
  });

  test('排到最前：最后一张插到第一张左边那道缝，这一排的卡依次让一格', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const second = await workbench.placeCard(CARDS.counter, { col: 8, row: 0, w: 8, h: 6 });
    const mover = await workbench.placeCard(CARDS.note, { col: 16, row: 0, w: 6, h: 6 });
    const grab = await workbench.grabPoint(mover.cardId);
    const seam = await workbench.seamPoint(first.cardId, 'left');
    await workbench.liftAndMoveTo(grab, seam);
    await expect(workbench.dropPreview).toHaveCount(1);
    await workbench.expectCardAt(first.cardId, { col: 6, row: 0, w: 8, h: 6 });
    await workbench.mouse.up();
    await expect.poll(() => workbench.rectOf(mover.cardId)).toEqual({ col: 0, row: 0, w: 6, h: 6 });
    expect(await workbench.rectOf(first.cardId)).toEqual({ col: 6, row: 0, w: 8, h: 6 });
    expect(await workbench.rectOf(second.cardId)).toEqual({ col: 14, row: 0, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('空白处落点压到别的卡：吸到附近放得下的地方，谁都不挤', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 6, h: 6 });
    const right = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    const { colPx } = await workbench.cellSize();
    const grab = await workbench.grabPoint(left.cardId);
    await workbench.mouse.move(grab.x, grab.y);
    await workbench.mouse.down();
    // 往右挪 5 列：第 5～11 列压到右边那张（第 10 列起），落点吸回第 4 列
    await workbench.mouse.move(grab.x + 5 * colPx, grab.y, { steps: 8 });
    await workbench.expectCardAt(right.cardId, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.mouse.up();
    await expect.poll(() => workbench.rectOf(left.cardId)).toEqual({ col: 4, row: 0, w: 6, h: 6 });
    expect(await workbench.rectOf(right.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：缩放', () => {
  test('拖右边只动右边，伸进邻居就把它往右挤开', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const right = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    const before = await workbench.boxOf(workbench.card(left.cardId));
    const handle = await workbench.centerOf(workbench.resizeHandle(left.cardId, 'e'));
    const target = await workbench.gridPoint({ col: 14, row: 3 });
    await workbench.mouse.move(handle.x, handle.y);
    await workbench.mouse.down();
    await workbench.mouse.move(target.x, target.y, { steps: 6 });
    // 拖动中：左边、上边、高度不变，右边跟着指针；邻居动着让到右边
    const during = await workbench.boxOf(workbench.card(left.cardId));
    expect(during.x).toBeCloseTo(before.x, 0);
    expect(during.y).toBeCloseTo(before.y, 0);
    expect(during.height).toBeCloseTo(before.height, 0);
    await workbench.expectCardAt(right.cardId, { col: 14, row: 0, w: 8, h: 6 });
    await workbench.mouse.up();
    await expect.poll(() => workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 0, w: 14, h: 6 });
    expect(await workbench.rectOf(right.cardId)).toEqual({ col: 14, row: 0, w: 8, h: 6 });
    await workbench.expectCardAt(left.cardId, { col: 0, row: 0, w: 14, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('拖左边往左扩：挡路的卡往左顶，顶到画布左边就由近到远变窄，缩到最小就停', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const far = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 6, h: 6 });
    const near = await workbench.placeCard(CARDS.counter, { col: 6, row: 0, w: 6, h: 6 });
    const grower = await workbench.placeCard(CARDS.note, { col: 12, row: 0, w: 6, h: 6 });
    const west = await workbench.centerOf(workbench.resizeHandle(grower.cardId, 'w'));
    const area = await workbench.areaBox();
    await workbench.drag(west, { x: area.x + 10, y: west.y });
    await expect
      .poll(() => workbench.rectOf(grower.cardId))
      .toEqual({ col: 8, row: 0, w: 10, h: 6 });
    expect(await workbench.rectOf(near.cardId)).toEqual({ col: 4, row: 0, w: 4, h: 6 });
    expect(await workbench.rectOf(far.cardId)).toEqual({ col: 0, row: 0, w: 4, h: 6 });
    await workbench.expectCardAt(near.cardId, { col: 4, row: 0, w: 4, h: 6 });
    await workbench.expectNoOverlap();
  });

  test('拖下边、左边：只沿那条边伸缩，缩到最小 4 列 × 3 行就停', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { col: 2, row: 2, w: 10, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    const south = await workbench.centerOf(workbench.resizeHandle(card.cardId, 's'));
    const aboveTop = await workbench.gridPoint({ col: 5, row: 1 });
    await workbench.drag(south, { x: south.x, y: aboveTop.y });
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 2, row: 2, w: 10, h: 3 });

    const west = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'w'));
    const pastRight = await workbench.gridPoint({ col: 15, row: 3 });
    await workbench.drag(west, { x: pastRight.x, y: west.y });
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 8, row: 2, w: 4, h: 3 });
    await workbench.expectCardAt(card.cardId, { col: 8, row: 2, w: 4, h: 3 });
  });

  test('拖四个角：按原来的长宽比整体放大，拖动中卡的边跟着指针按像素走；松手才吸附到最近的格线', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { col: 2, row: 2, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 24, row: 0, w: 6, h: 6 });
    const before = await workbench.boxOf(workbench.card(card.cardId));
    const corner = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'se'));
    // 指针沿着卡的对角线拖到原来的 1.5 倍：宽高差 4 像素才到格线，看得出没有一格一格跳
    const scale = 1.5;
    const target = { x: before.x + before.width * scale, y: before.y + before.height * scale };
    await workbench.mouse.move(corner.x, corner.y);
    await workbench.mouse.down();
    await workbench.mouse.move(target.x, target.y, { steps: 6 });
    await workbench.expectBox(workbench.card(card.cardId), {
      x: before.x,
      y: before.y,
      width: before.width * scale,
      height: before.height * scale,
    });
    await workbench.mouse.up();
    // 8 × 6 的 1.5 倍是 12 × 9，松手后四条边各吸到最近的格线上
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 2, row: 2, w: 12, h: 9 });
    await workbench.expectCardAt(card.cardId, { col: 2, row: 2, w: 12, h: 9 });
  });

  test('拖角：长宽比还是原来的，横着伸进邻居就把它挤开', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { col: 2, row: 2, w: 8, h: 6 });
    const neighbor = await workbench.placeCard(CARDS.counter, { col: 14, row: 0, w: 6, h: 16 });
    const before = await workbench.boxOf(workbench.card(card.cardId));
    const corner = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'se'));
    await workbench.mouse.move(corner.x, corner.y);
    await workbench.mouse.down();
    await workbench.mouse.move(before.x + before.width * 2, before.y + before.height * 2, {
      steps: 6,
    });
    const during = await workbench.boxOf(workbench.card(card.cardId));
    expect(during.width / during.height).toBeCloseTo(before.width / before.height, 2);
    await workbench.expectCardAt(neighbor.cardId, { col: 18, row: 0, w: 6, h: 16 });
    await workbench.mouse.up();
    await expect
      .poll(() => workbench.rectOf(card.cardId))
      .toEqual({ col: 2, row: 2, w: 16, h: 12 });
    expect(await workbench.rectOf(neighbor.cardId)).toEqual({ col: 18, row: 0, w: 6, h: 16 });
    await workbench.expectNoOverlap();
  });

  test('拖左边越过画布左边时停在画布边上', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { col: 2, row: 8, w: 6, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    const west = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'w'));
    const area = await workbench.areaBox();
    await workbench.drag(west, { x: area.x - 30, y: west.y });
    await expect.poll(() => workbench.rectOf(card.cardId)).toEqual({ col: 0, row: 8, w: 8, h: 6 });
  });

  test('双击缩放边：往空白处一直伸到碰到邻居或画布边', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(CARDS.note, { col: 0, row: 2, w: 8, h: 6 });
    const right = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    // 每伸一次都等卡的过渡停下再点下一个把手；点把手不让 Playwright 滚画布（WITHOUT_SCROLLING）：
    // 把手还没停稳、被挡住时它会重试并自己滚动，后面「伸到当前这一屏的右边」就差出一列
    await workbench.resizeHandle(left.cardId, 'e').dblclick(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 2, w: 10, h: 6 });
    await workbench.expectCardAt(left.cardId, { col: 0, row: 2, w: 10, h: 6 });
    await workbench.resizeHandle(left.cardId, 's').dblclick(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.rectOf(left.cardId))
      .toEqual({ col: 0, row: 2, w: 10, h: 14 });
    await workbench.expectCardAt(left.cardId, { col: 0, row: 2, w: 10, h: 14 });
    await workbench.resizeHandle(left.cardId, 'n').dblclick(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.rectOf(left.cardId))
      .toEqual({ col: 0, row: 0, w: 10, h: 16 });
    await workbench.expectCardAt(left.cardId, { col: 0, row: 0, w: 10, h: 16 });
    // 右边没有邻居：伸到当前这一屏的右边，不会伸出去几百列。「这一屏」从第 0 列开始，先核对画布没滚过
    expect(await workbench.settledScrollLeft()).toBe(0);
    await workbench.resizeHandle(right.cardId, 'e').dblclick(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.rectOf(right.cardId))
      .toEqual({ col: 10, row: 0, w: 22, h: 6 });
    expect(await workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 0, w: 10, h: 16 });
    await workbench.expectNoOverlap();
  });
});

test.describe('卡片：放大', () => {
  test('点放大按钮，卡临时铺满画布区、跟画布区并成一个框，别的卡藏起来；再点还原，位置和大小不变', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const other = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    const before = await workbench.boxOf(workbench.card(target.cardId));
    await workbench.cardButton(target.cardId, '放大').click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    await expect(workbench.header(target.cardId)).toContainText('临时放大 · Esc 还原');
    await expect(workbench.card(other.cardId)).toHaveAttribute('data-hidden', 'true');
    await workbench.expectBox(workbench.card(target.cardId), await workbench.areaBox());
    const canvas = await workbench.canvas();
    expect(canvas.maximizedCardId).toBe(target.cardId);
    expect(await workbench.rectOf(target.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });

    await workbench.cardButton(target.cardId, '还原').click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    await expect(workbench.card(other.cardId)).toHaveAttribute('data-hidden', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
    await workbench.expectBox(workbench.card(target.cardId), before);
  });

  test('放大和还原都是动过去的，不是瞬移', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(CARDS.note, { col: 2, row: 2, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    await workbench.recordTransitions();
    await workbench.cardButton(target.cardId, '放大').click(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.transitionsOf(target.cardId))
      .toEqual(expect.arrayContaining(['left', 'top', 'width', 'height']));
    const maximizedCount = (await workbench.transitionsOf(target.cardId)).length;
    await workbench.cardButton(target.cardId, '还原').click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => (await workbench.transitionsOf(target.cardId)).length)
      .toBeGreaterThan(maximizedCount);
    await workbench.expectCardAt(target.cardId, { col: 2, row: 2, w: 8, h: 6 });
  });

  test('双击标题栏放大，再双击还原', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    const grab = await workbench.grabPoint(target.cardId);
    await workbench.mouse.dblclick(grab.x, grab.y);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    expect((await workbench.canvas()).maximizedCardId).toBe(target.cardId);
    const maximizedGrab = await workbench.grabPoint(target.cardId);
    await workbench.mouse.dblclick(maximizedGrab.x, maximizedGrab.y);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
    expect(await workbench.rectOf(target.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });

  test('放大时按 Esc 还原', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(target.cardId, '放大').click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    await page.keyboard.press('Escape');
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
  });

  test('滚到半列的位置再放大，放大的卡照样正好铺满画布区', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const target = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(5.4 * colPx);
    await workbench.cardButton(target.cardId, '放大').click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    await workbench.expectBox(workbench.card(target.cardId), await workbench.areaBox());
    await page.keyboard.press('Escape');
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    await workbench.expectCardAt(target.cardId, { col: 10, row: 0, w: 8, h: 6 });
  });

  test('同一时间一张画布上最多放大一张', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    const second = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(first.cardId, '放大').click(WITHOUT_SCROLLING);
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
    const target = await workbench.placeCard(CARDS.counter, { col: 0, row: 0, w: 8, h: 6 });
    const other = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    const secondTabId = await workbench.addTab(target.cardId, CARDS.counter);
    await expect.poll(async () => (await workbench.tab(secondTabId))?.status).toBe('ready');
    await workbench.cardButton(target.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect(workbench.card(target.cardId)).toHaveCount(0);
    expect(await workbench.tab(target.tabId)).toBeUndefined();
    expect(await workbench.tab(secondTabId)).toBeUndefined();
    expect(await workbench.rectOf(other.cardId)).toEqual({ col: 10, row: 0, w: 8, h: 6 });
  });

  test('关闭卡片：有页签有未保存的改动时先确认，取消就什么都不关，确认才关', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    await workbench.fillWithoutScrolling(
      workbench.card(target.cardId).getByRole('textbox', { name: '便签' }),
      '还没保存',
    );
    const counterTabId = await workbench.addTab(target.cardId, CARDS.counter);
    await workbench.cardButton(target.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    const dialog = page.getByRole('alertdialog', { name: '关闭有未保存改动的页签？' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('便签');
    await dialog.getByRole('button', { name: '取消' }).click(WITHOUT_SCROLLING);
    await expect(dialog).toHaveCount(0);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([target.tabId, counterTabId]);
    expect(await workbench.tabState(target.tabId)).toEqual({ draft: '还没保存', saved: '' });

    await workbench.cardButton(target.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await dialog.getByRole('button', { name: '关闭' }).click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveCount(0);
    expect(await workbench.tab(target.tabId)).toBeUndefined();
    expect(await workbench.tab(counterTabId)).toBeUndefined();
  });
});
