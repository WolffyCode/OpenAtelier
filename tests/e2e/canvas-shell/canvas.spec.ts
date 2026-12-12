import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 鼠标滚轮一格（Playwright 的 wheel 按像素给）
const WHEEL_STEP = 120;
// 一格增量大的滚轮缩放：照 workbench 的 COARSE_ZOOM_RATE
const COARSE_ZOOM_RATE = 0.0025;

/** 塞满 60 行字的便签：内容能滚。 */
async function fillLongNote(workbench: WorkbenchPage, cardId: string): Promise<void> {
  const textbox = workbench.card(cardId).getByRole('textbox', { name: '便签' });
  const lines = Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行`);
  await workbench.fillWithoutScrolling(textbox, lines.join('\n'));
  await textbox.evaluate((element) => {
    element.scrollTop = 0;
  });
}

test.describe('画布：一层世界和镜头', () => {
  test('画布区没有滚动条，世界层按镜头平移缩放；卡按像素摆，窗口变了已摆的卡大小不变', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 30, w: 400, h: 300 };
    const card = await workbench.placeCard(CARDS.note, rect);
    await workbench.expectCardAt(card.cardId, rect);
    const overflow = await workbench.canvasArea.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(overflow.scrollWidth).toBe(overflow.clientWidth);

    await workbench.setCamera({ x: 20, y: 10, zoom: 0.5 });
    await workbench.expectCardAt(card.cardId, rect);
    const box = await workbench.boxOf(workbench.card(card.cardId));
    expect(box.width).toBeCloseTo(200, 0);

    await page.setViewportSize({ width: 1000, height: 600 });
    await workbench.expectCardAt(card.cardId, rect);
    expect(await workbench.rectOf(card.cardId)).toEqual(rect);
  });

  test('离眼前远的卡不画：只画视口四周各外扩 1/4 屏以内的，镜头挪过去才画出来；离开的先藏着（需求 0193）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const area = await workbench.areaBox();
    await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 300, h: 200 });
    // 隔一屏摆一张：外扩的 1/4 屏碰不到相邻那张
    const farScreens = [2, 4, 6, 8];
    for (const screen of farScreens) {
      await workbench.placeFarCard(CARDS.note, {
        x: screen * area.width,
        y: screen * area.height,
        w: 300,
        h: 200,
      });
    }
    // 藏着的卡（离开眼前、还没卸掉）还挂着但不画，不算（需求 0193）
    const drawnCards = (): Promise<number> =>
      page.locator('[data-card-id]:not([data-parked="true"])').count();
    await expect.poll(drawnCards).toBe(1);
    // 选中的卡不管在哪都画：点一下空白处取消选中，眼前只剩镜头那一屏里的卡
    const blank = await workbench.screenPointOf({ x: 700, y: 400 });
    await workbench.page.mouse.click(blank.x, blank.y);
    await workbench.setCamera({ x: 6 * area.width, y: 6 * area.height, zoom: 1 });
    await expect.poll(drawnCards).toBe(1);
    expect((await workbench.canvas()).cards).toHaveLength(farScreens.length + 1);
    await expect(page.locator('[data-card-id][data-parked="true"]').first()).toBeAttached();
  });

  test('浮岛写着卡数、缩放比例；有卡叠着时出「n 张叠着」（需求 0195，原来的状态栏）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const island = page.getByRole('toolbar', { name: '浮岛' });
    await expect(page.getByRole('contentinfo')).toHaveCount(0);
    const first = await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 300, h: 200 });
    await workbench.placeCard(CARDS.counter, { x: 400, y: 20, w: 300, h: 200 });
    await expect(island.locator('[data-zoom-level]')).toHaveText('100%');
    await expect(island.getByTitle('2 张卡')).toHaveText('2');
    await expect(island.locator('[data-stacked-count]')).toHaveCount(0);
    await workbench.dispatchCanvas('moveCard', {
      cardId: first.cardId,
      rect: { x: 380, y: 60, w: 300, h: 200 },
    });
    await expect(island.getByTitle('2 张叠着')).toHaveText('2张叠着');
    await workbench.setCamera({ x: 0, y: 0, zoom: 0.5 });
    await expect(island.locator('[data-zoom-level]')).toHaveText('50%');
  });

  test('镜头停下来才记进画布模型；刷新页面后还是那个镜头', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 300, h: 200 });
    const blank = await workbench.screenPointOf({ x: 600, y: 400 });
    await workbench.drag(blank, { x: blank.x - 200, y: blank.y - 100 });
    await expect
      .poll(async () => (await workbench.canvas()).camera)
      .toEqual({
        x: 200,
        y: 100,
        zoom: 1,
      });
    await page.reload();
    await expect(workbench.canvasArea).toBeVisible();
    await expect.poll(() => workbench.camera()).toEqual({ x: 200, y: 100, zoom: 1 });
  });
});

test.describe('画布：平移', () => {
  test('按住空白处拖动平移画布，卡在世界里不动；Esc 回到拖之前', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 20, y: 20, w: 300, h: 200 };
    const card = await workbench.placeCard(CARDS.note, rect);
    const start = await workbench.screenPointOf({ x: 600, y: 400 });
    await workbench.drag(start, { x: start.x - 300, y: start.y + 20 });
    await expect.poll(() => workbench.camera()).toEqual({ x: 300, y: -20, zoom: 1 });
    expect(await workbench.rectOf(card.cardId)).toEqual(rect);
    await workbench.expectCardAt(card.cardId, rect);

    await workbench.liftAndMoveTo(start, { x: start.x - 100, y: start.y - 100 });
    await expect.poll(() => workbench.camera()).toEqual({ x: 400, y: 80, zoom: 1 });
    await page.keyboard.press('Escape');
    await workbench.page.mouse.up();
    await expect.poll(() => workbench.camera()).toEqual({ x: 300, y: -20, zoom: 1 });
  });

  test('按住中键在卡上拖也是平移画布，卡不动', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 20, y: 20, w: 300, h: 200 };
    const card = await workbench.placeCard(CARDS.counter, rect);
    const center = await workbench.centerOf(workbench.card(card.cardId));
    await workbench.page.mouse.move(center.x, center.y);
    await workbench.page.mouse.down({ button: 'middle' });
    await workbench.page.mouse.move(center.x - 150, center.y - 50, { steps: 4 });
    await workbench.page.mouse.up({ button: 'middle' });
    await expect.poll(() => workbench.camera()).toEqual({ x: 150, y: 50, zoom: 1 });
    expect(await workbench.rectOf(card.cardId)).toEqual(rect);
  });

  test('没选中卡时滚轮在哪都平移画布：空白处、卡的内容上都一样；按住 Shift 竖着滚变成横着走', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 400, h: 300 });
    await fillLongNote(workbench, note.cardId);
    // 往便签里打字选中了它：点一下空白处取消选中
    const blank = await workbench.screenPointOf({ x: 700, y: 400 });
    await workbench.page.mouse.click(blank.x, blank.y);
    await expect(workbench.card(note.cardId)).toHaveAttribute('data-focused', 'false');
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await expect.poll(() => workbench.camera()).toEqual({ x: 0, y: WHEEL_STEP, zoom: 1 });

    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    const over = await workbench.centerOf(textbox);
    await workbench.page.mouse.move(over.x, over.y);
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await expect.poll(() => workbench.camera()).toEqual({ x: 0, y: 2 * WHEEL_STEP, zoom: 1 });
    expect(await textbox.evaluate((element) => element.scrollTop)).toBe(0);

    await page.keyboard.down('Shift');
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await page.keyboard.up('Shift');
    await expect
      .poll(() => workbench.camera())
      .toEqual({
        x: WHEEL_STEP,
        y: 2 * WHEEL_STEP,
        zoom: 1,
      });
  });

  test('选中一张卡、指针在它的内容上：滚轮只滚内容，滚到底画布也不动；指针在空白处照样平移', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 400, h: 300 });
    await fillLongNote(workbench, note.cardId);
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    await textbox.click(WITHOUT_SCROLLING);
    await expect(workbench.card(note.cardId)).toHaveAttribute('data-focused', 'true');
    await textbox.evaluate((element) => {
      element.scrollTop = 0;
    });
    const over = await workbench.centerOf(textbox);
    await workbench.page.mouse.move(over.x, over.y);
    await workbench.page.mouse.wheel(0, 100);
    await expect.poll(() => textbox.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await textbox.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await workbench.page.mouse.wheel(0, 100);
    expect(await workbench.camera()).toEqual({ x: 0, y: 0, zoom: 1 });

    const blank = await workbench.screenPointOf({ x: 700, y: 400 });
    await workbench.page.mouse.move(blank.x, blank.y);
    // 隔开上一下手势：同一下手势从头到尾归同一个
    await page.waitForTimeout(300);
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await expect.poll(() => workbench.camera()).toEqual({ x: 0, y: WHEEL_STEP, zoom: 1 });
  });

  test('拖着卡滚轮：画布平移，卡还贴着指针，松手落在指针下面', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 20, y: 20, w: 300, h: 200 };
    const dragged = await workbench.placeCard(CARDS.counter, rect);
    const grab = await workbench.grabPoint(dragged.cardId);
    const to = { x: grab.x + 200, y: grab.y + 100 };
    await workbench.liftAndMoveTo(grab, to);
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await expect.poll(() => workbench.camera()).toEqual({ x: 0, y: WHEEL_STEP, zoom: 1 });
    await workbench.page.mouse.up();
    await expect
      .poll(() => workbench.rectOf(dragged.cardId))
      .toEqual({ ...rect, x: rect.x + 200, y: rect.y + 100 + WHEEL_STEP });
  });
});

test.describe('画布：缩放', () => {
  test('⌘ + 滚轮以指针为中心缩放（需求 0217）：选中了便签、指针在它里面也是缩放画布', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 400, h: 300 });
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    await textbox.click(WITHOUT_SCROLLING);
    await expect(workbench.card(note.cardId)).toHaveAttribute('data-focused', 'true');
    const anchorWorld = { x: 200, y: 150 };
    const anchor = await workbench.screenPointOf(anchorWorld);
    await workbench.page.mouse.move(anchor.x, anchor.y);
    await page.keyboard.down('Meta');
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await page.keyboard.up('Meta');
    const zoom = Math.exp(-WHEEL_STEP * COARSE_ZOOM_RATE);
    await expect.poll(async () => (await workbench.camera()).zoom).toBeCloseTo(zoom, 4);
    const after = await workbench.screenPointOf(anchorWorld);
    expect(after.x).toBeCloseTo(anchor.x, 0);
    expect(after.y).toBeCloseTo(anchor.y, 0);
  });

  test('临时放大着一张卡时 ⌘ + 滚轮：卡先还原，再以指针为中心缩放画布（需求 0217）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 400, h: 300 });
    const grab = await workbench.grabPoint(note.cardId);
    await workbench.page.mouse.dblclick(grab.x, grab.y);
    await expect(workbench.card(note.cardId)).toHaveAttribute('data-maximized', 'true');
    const anchorWorld = { x: 200, y: 150 };
    const anchor = await workbench.screenPointOf(anchorWorld);
    await workbench.page.mouse.move(anchor.x, anchor.y);
    await page.keyboard.down('Meta');
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await page.keyboard.up('Meta');
    await expect(workbench.card(note.cardId)).toHaveAttribute('data-maximized', 'false');
    const zoom = Math.exp(-WHEEL_STEP * COARSE_ZOOM_RATE);
    await expect.poll(async () => (await workbench.camera()).zoom).toBeCloseTo(zoom, 4);
    const after = await workbench.screenPointOf(anchorWorld);
    expect(after.x).toBeCloseTo(anchor.x, 0);
    expect(after.y).toBeCloseTo(anchor.y, 0);
  });

  test('捏合（浏览器报成按着 ⌃ 的滚轮）以指针为中心缩放：指针下面那一点不动，缩放比例最小停在 10%', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 300, h: 200 });
    const anchorWorld = { x: 500, y: 300 };
    const anchor = await workbench.screenPointOf(anchorWorld);
    await workbench.page.mouse.move(anchor.x, anchor.y);
    await page.keyboard.down('Control');
    await workbench.page.mouse.wheel(0, WHEEL_STEP);
    await page.keyboard.up('Control');
    const zoom = Math.exp(-WHEEL_STEP * COARSE_ZOOM_RATE);
    await expect.poll(async () => (await workbench.camera()).zoom).toBeCloseTo(zoom, 4);
    const after = await workbench.screenPointOf(anchorWorld);
    expect(after.x).toBeCloseTo(anchor.x, 0);
    expect(after.y).toBeCloseTo(anchor.y, 0);

    await page.keyboard.down('Control');
    for (let step = 0; step < 20; step += 1) {
      await workbench.page.mouse.wheel(0, WHEEL_STEP);
    }
    await page.keyboard.up('Control');
    await expect.poll(async () => (await workbench.camera()).zoom).toBeCloseTo(0.1, 4);
  });
});

test.describe('画布：新卡和网格点', () => {
  test('空画布上右键新建：左上角落在右键点的地方，按卡片类型的默认大小 8 × 8 格换成像素', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const cardId = await workbench.createCardByRightClick({ x: 100, y: 80 }, '便签');
    const size = await workbench.pixelSizeOf({ w: 8, h: 8 });
    const rect = await workbench.rectOf(cardId);
    expect(rect.x).toBeCloseTo(100, 0);
    expect(rect.y).toBeCloseTo(80, 0);
    expect(rect.w).toBeCloseTo(size.w, 0);
    expect(rect.h).toBeCloseTo(size.h, 0);
    await workbench.expectCardAt(cardId, rect);
  });

  test('网格点平时看不见；拖卡、改大小时浮现，松手淡出；每半格一个点，跟着缩放疏密', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { x: 40, y: 40, w: 400, h: 300 });
    const dots = workbench.gridDots;
    await expect(dots).toHaveAttribute('data-visible', 'false');
    await expect(dots).toHaveCSS('opacity', '0');
    await expect(dots).toHaveCSS('transition-property', 'opacity');

    const grab = await workbench.grabPoint(card.cardId);
    await workbench.liftAndMoveTo(grab, { x: grab.x + 80, y: grab.y });
    await expect(dots).toHaveAttribute('data-visible', 'true');
    await expect(dots).toHaveCSS('opacity', '1');
    await workbench.page.mouse.up();
    await expect(dots).toHaveAttribute('data-visible', 'false');

    const east = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'e'));
    await workbench.liftAndMoveTo(east, { x: east.x + 40, y: east.y });
    await expect(dots).toHaveAttribute('data-visible', 'true');
    await workbench.page.mouse.up();
    await expect(dots).toHaveAttribute('data-visible', 'false');

    const spacing = async (): Promise<number[]> =>
      (await dots.evaluate((element) => getComputedStyle(element).backgroundSize))
        .split(' ')
        .map((part) => Number.parseFloat(part));
    const { colPx, rowPx } = await workbench.cellSize();
    const [spacingX = 0, spacingY = 0] = await spacing();
    expect(spacingX).toBeCloseTo(colPx / 2, 1);
    expect(spacingY).toBeCloseTo(rowPx / 2, 1);
    await workbench.setCamera({ x: 0, y: 0, zoom: 0.5 });
    await expect.poll(async () => (await spacing())[0] ?? 0).toBeCloseTo(colPx / 4, 1);
  });
});
