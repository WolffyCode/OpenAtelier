import { expect, test } from '@playwright/test';
import { CARD_GAP, CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 画布区上面的顶栏 40 加下面的状态栏 30（需求 0012）
const TITLEBAR_AND_STATUS_PX = 70;

test.describe('画布：网格和滚动', () => {
  test('画布 16 行、一屏 32 列，格子大小随窗口变；画布总比最右边的卡和当前看到的地方多出一屏，滚到哪长到哪', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const tall = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 16 });
    await workbench.placeCard(CARDS.counter, { col: 40, row: 2, w: 4, h: 3 });
    const expectGrid = async (): Promise<void> => {
      const area = await workbench.areaBox();
      const colPx = (area.width - CARD_GAP) / 32;
      // 一张 16 行高的卡从画布区顶上铺到底下，四周各留半个间距的边加半个间距
      await workbench.expectBox(workbench.card(tall.cardId), {
        x: area.x + CARD_GAP,
        y: area.y + CARD_GAP,
        width: 8 * colPx - CARD_GAP,
        height: area.height - 2 * CARD_GAP,
      });
      // 最右边的卡右边是第 44 列，再多出一屏 32 列
      await expect
        .poll(() => workbench.viewport.evaluate((element) => element.scrollWidth))
        .toBeCloseTo(8 + (44 + 32) * colPx, -1);
    };
    await expectGrid();
    await page.setViewportSize({ width: 1000, height: 600 });
    await expect
      .poll(async () => (await workbench.areaBox()).height)
      .toBe(600 - TITLEBAR_AND_STATUS_PX);
    await expectGrid();

    const { colPx } = await workbench.cellSize();
    const widthBefore = await workbench.viewport.evaluate((element) => element.scrollWidth);
    await workbench.scrollTo(widthBefore);
    // 滚到最右边以后，当前看到的地方右边又多出一屏
    await expect
      .poll(() => workbench.viewport.evaluate((element) => element.scrollWidth))
      .toBeGreaterThan(widthBefore);
    const viewCol = Math.round((await workbench.scrollLeft()) / colPx);
    await expect
      .poll(() => workbench.viewport.evaluate((element) => element.scrollWidth))
      .toBeCloseTo(8 + (viewCol + 32 + 32) * colPx, -1);
    // 什么都没放就滚回来：滚出来的空白收掉，回到最右边的卡再多一屏（需求 0023）
    await workbench.scrollTo(0);
    await expect
      .poll(() => workbench.viewport.evaluate((element) => element.scrollWidth))
      .toBeCloseTo(8 + (44 + 32) * colPx, -1);
  });

  test('画布有 20 屏卡：页面上只有眼前这几屏的卡，滚到哪画到哪（需求 0023）', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const screens = 20;
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    for (let screen = 2; screen < screens; screen += 1) {
      await workbench.placeFarCard(CARDS.note, { col: screen * 32, row: 0, w: 8, h: 6 });
    }
    const drawnCards = (): Promise<number> => page.locator('[data-card-id]').count();
    // 眼前这一屏加左右各半屏：只有第 0 屏那张
    await expect.poll(drawnCards).toBe(1);
    const { colPx } = await workbench.cellSize();
    // 滚到第 10 屏：这一屏那张，加上右边半屏里第 11 屏开头那张
    await workbench.scrollTo(10 * 32 * colPx);
    await expect.poll(drawnCards).toBe(2);
    expect((await workbench.canvas()).cards).toHaveLength(screens - 1);
  });

  test('状态栏里一直有缩略图，画着各张卡在整张画布里的位置；选中的那张卡是亮的', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 40, row: 0, w: 6, h: 6 });
    const statusBar = page.getByRole('contentinfo', { name: '状态栏' });
    const minimap = statusBar.getByRole('scrollbar', { name: '整张画布：点或拖动来滚动' });
    await expect(minimap).toBeVisible();
    // 缩略图上的块按卡片在整张画布里的位置画：第 40 列那张卡画在 40 / 总列数 的地方
    const blocks = minimap.locator('i');
    await expect(blocks).toHaveCount(2);
    const columns = Math.round(
      ((await workbench.viewport.evaluate((element) => element.scrollWidth)) - CARD_GAP) /
        (await workbench.cellSize()).colPx,
    );
    const track = await workbench.boxOf(minimap);
    const farBlock = await workbench.boxOf(blocks.nth(1));
    expect(farBlock.x - track.x).toBeCloseTo((40 / columns) * track.width, 0);
    expect(farBlock.width).toBeCloseTo((6 / columns) * track.width, 0);
    await page
      .getByRole('group', { name: '这张卡' })
      .first()
      .getByRole('textbox')
      .click(WITHOUT_SCROLLING);
    await expect(blocks.nth(0)).toHaveAttribute('data-focused', 'true');
    await expect(blocks.nth(1)).toHaveAttribute('data-focused', 'false');
    await expect(statusBar).toContainText('第 1–32 列');
    await expect(statusBar).toContainText('2 张卡');
  });

  test('点、拖状态栏里的缩略图都能滚动画布，列号跟着变', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 40, row: 0, w: 6, h: 6 });
    const statusBar = page.getByRole('contentinfo', { name: '状态栏' });
    const minimap = statusBar.getByRole('scrollbar', { name: '整张画布：点或拖动来滚动' });
    const track = await workbench.boxOf(minimap);
    const scrollWidth = await workbench.viewport.evaluate((element) => element.scrollWidth);
    const clientWidth = await workbench.viewport.evaluate((element) => element.clientWidth);
    await workbench.mouse.click(track.x + track.width / 2, track.y + track.height / 2);
    const afterClick = await workbench.scrollLeft();
    // 浏览器会把点的坐标取整（WebKit 往下取），缩略图只有 180 宽，差的这不到一个像素在画布上是十几像素：
    // 允许差缩略图上一个像素对应的画布宽度
    const canvasPxPerTrackPx = scrollWidth / track.width;
    expect(Math.abs(afterClick - (scrollWidth / 2 - clientWidth / 2))).toBeLessThanOrEqual(
      canvasPxPerTrackPx,
    );
    await expect(statusBar).not.toContainText('第 1–32 列');

    await workbench.drag(
      { x: track.x + track.width / 2, y: track.y + track.height / 2 },
      { x: track.x + 2, y: track.y + track.height / 2 },
    );
    expect(await workbench.scrollLeft()).toBe(0);
    await expect(statusBar).toContainText('第 1–32 列');
  });

  test('没按 Shift 时滚轮不挪画布：空白处、标题栏上滚都不动；按住 Shift 在哪滚都横着走（需求 0082）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 40, row: 0, w: 6, h: 6 });
    const blank = await workbench.cellCenter({ col: 15, row: 10 });
    await workbench.mouse.move(blank.x, blank.y);
    await workbench.mouse.wheel(0, 120);
    const header = await workbench.centerOf(workbench.header(note.cardId));
    await workbench.mouse.move(header.x, header.y);
    await workbench.mouse.wheel(0, 120);
    // 再按住 Shift 滚同样一下：画布正好走这一下，说明前面两下都没带动画布
    await page.keyboard.down('Shift');
    await workbench.mouse.wheel(0, 120);
    await page.keyboard.up('Shift');
    await expect.poll(() => workbench.scrollLeft()).toBe(120);
  });

  test('滚轮停在卡片内容上只滚内容，滚到底再滚画布也不动；按住 Shift 画布横着走、内容不动（需求 0082）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 5 });
    await workbench.placeCard(CARDS.counter, { col: 40, row: 0, w: 6, h: 6 });
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    const lines = Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行`);
    await workbench.fillWithoutScrolling(textbox, lines.join('\n'));
    await textbox.evaluate((element) => {
      element.scrollTop = 0;
    });
    const textScrollTop = (): Promise<number> => textbox.evaluate((element) => element.scrollTop);
    const center = await workbench.centerOf(textbox);
    await workbench.mouse.move(center.x, center.y);
    await workbench.mouse.wheel(0, 100);
    await expect.poll(textScrollTop).toBeGreaterThan(0);
    await textbox.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const bottom = await textScrollTop();
    await workbench.mouse.wheel(0, 100);
    await page.keyboard.down('Shift');
    await workbench.mouse.wheel(0, 100);
    await page.keyboard.up('Shift');
    await expect.poll(() => workbench.scrollLeft()).toBe(100);
    expect(await textScrollTop()).toBe(bottom);
  });

  test('拖着卡、指针停在别的卡上直接滚：画布横着走，那张卡的内容不动（需求 0082）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const dragged = await workbench.placeCard(CARDS.counter, { col: 0, row: 0, w: 6, h: 6 });
    const note = await workbench.placeCard(CARDS.note, { col: 8, row: 0, w: 8, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 40, row: 0, w: 6, h: 6 });
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    const lines = Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行`);
    await workbench.fillWithoutScrolling(textbox, lines.join('\n'));
    await textbox.evaluate((element) => {
      element.scrollTop = 0;
    });
    const over = await workbench.centerOf(textbox);
    await workbench.liftAndMoveTo(await workbench.grabPoint(dragged.cardId), over);
    await workbench.mouse.wheel(0, 100);
    await expect.poll(() => workbench.scrollLeft()).toBeGreaterThanOrEqual(100);
    expect(await textbox.evaluate((element) => element.scrollTop)).toBe(0);
    await page.keyboard.press('Escape');
    await workbench.mouse.up();
  });

  test('按住画布空白处拖动，平移画布', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 40, row: 0, w: 6, h: 6 });
    const start = await workbench.cellCenter({ col: 15, row: 10 });
    await workbench.drag(start, { x: start.x - 300, y: start.y + 20 });
    expect(await workbench.scrollLeft()).toBeCloseTo(300, 0);
    const end = await workbench.cellCenter({ col: 20, row: 10 });
    await workbench.drag(end, { x: end.x + 100, y: end.y });
    expect(await workbench.scrollLeft()).toBeCloseTo(200, 0);
    // 平移只滚画布，不动卡片
    expect(await workbench.rectOf(left.cardId)).toEqual({ col: 0, row: 0, w: 8, h: 6 });
  });
});

test.describe('画布：新卡的大小', () => {
  test('空画布上右键新建的第一张卡按卡片类型的默认大小 8 × 8 摆在点的那一格，不铺满这一屏', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const cardId = await workbench.createCardByRightClick({ col: 3, row: 3 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 3, row: 3, w: 8, h: 8 });
    await workbench.expectCardAt(cardId, { col: 3, row: 3, w: 8, h: 8 });
  });

  test('画布上只有一张卡时照样有缩放把手，能拖动、能缩放', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const cardId = await workbench.createCardByRightClick({ col: 3, row: 3 }, '计数器');
    await expect(workbench.card(cardId).locator('[data-edge]')).toHaveCount(8);
    await workbench.dragCardBy(cardId, { cols: 4, rows: 2 });
    await expect.poll(() => workbench.rectOf(cardId)).toEqual({ col: 7, row: 5, w: 8, h: 8 });
    // 等卡落稳再去抓缩放把手，不然抓到的是它还在半路上时的位置
    await workbench.expectCardAt(cardId, { col: 7, row: 5, w: 8, h: 8 });
    const { colPx } = await workbench.cellSize();
    const east = await workbench.centerOf(workbench.resizeHandle(cardId, 'e'));
    await workbench.drag(east, { x: east.x + 2 * colPx, y: east.y });
    await expect.poll(() => workbench.rectOf(cardId)).toEqual({ col: 7, row: 5, w: 10, h: 8 });
    await workbench.expectCardAt(cardId, { col: 7, row: 5, w: 10, h: 8 });
  });

  // 以前只剩一张卡时它会铺满这一屏；这条规则取消了，关卡片不该再动剩下的卡
  test('滚到别处后关掉一张卡、只剩一张时，剩下那张的位置和大小都不变', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const closing = await workbench.placeCard(CARDS.counter, { col: 30, row: 0, w: 8, h: 6 });
    const staying = await workbench.placeCard(CARDS.counter, { col: 40, row: 2, w: 6, h: 6 });
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(30 * colPx);
    await workbench.cardButton(closing.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.card(closing.cardId)).toHaveCount(0);
    expect(await workbench.rectOf(staying.cardId)).toEqual({ col: 40, row: 2, w: 6, h: 6 });
    await workbench.expectCardAt(staying.cardId, { col: 40, row: 2, w: 6, h: 6 });
  });
});

test.describe('画布：网格点', () => {
  test('平时看不见；拖动卡片、缩放卡片时浮现，松手后淡出', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { col: 2, row: 2, w: 8, h: 6 });
    const dots = workbench.gridDots;
    await expect(dots).toHaveAttribute('data-visible', 'false');
    await expect(dots).toHaveCSS('opacity', '0');
    // 浮现和淡出都是 opacity 的过渡，不是一下子出现、消失
    await expect(dots).toHaveCSS('transition-property', 'opacity');
    const { colPx } = await workbench.cellSize();

    const grab = await workbench.grabPoint(card.cardId);
    await workbench.mouse.move(grab.x, grab.y);
    await workbench.mouse.down();
    await workbench.mouse.move(grab.x + 2 * colPx, grab.y, { steps: 4 });
    await expect(dots).toHaveAttribute('data-visible', 'true');
    await expect(dots).toHaveCSS('opacity', '1');
    await workbench.mouse.up();
    await expect(dots).toHaveAttribute('data-visible', 'false');
    await expect(dots).toHaveCSS('opacity', '0');

    const east = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'e'));
    await workbench.mouse.move(east.x, east.y);
    await workbench.mouse.down();
    await workbench.mouse.move(east.x + colPx, east.y, { steps: 4 });
    await expect(dots).toHaveAttribute('data-visible', 'true');
    await expect(dots).toHaveCSS('opacity', '1');
    await workbench.mouse.up();
    await expect(dots).toHaveAttribute('data-visible', 'false');
    await expect(dots).toHaveCSS('opacity', '0');
  });

  test('网格点每半列、半行一个，比格子密一倍；固定区取消了，有固定的卡时也铺满整个画布区', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click(WITHOUT_SCROLLING);
    await expect(workbench.card(pinned.cardId)).toHaveAttribute('data-status', 'pinned');
    const { colPx, rowPx } = await workbench.cellSize();
    const backgroundSize = await workbench.gridDots.evaluate(
      (element) => getComputedStyle(element).backgroundSize,
    );
    const [spacingX = 0, spacingY = 0] = backgroundSize
      .split(' ')
      .map((part) => Number.parseFloat(part));
    expect(spacingX).toBeCloseTo(colPx / 2, 1);
    expect(spacingY).toBeCloseTo(rowPx / 2, 1);
    await expect(workbench.gridDots).toHaveCSS('background-image', /radial-gradient/);
    const area = await workbench.areaBox();
    const dots = await workbench.boxOf(workbench.gridDots);
    expect(dots.x).toBeCloseTo(area.x, 0);
    expect(dots.y).toBeCloseTo(area.y, 0);
    expect(dots.height).toBeCloseTo(area.height, 0);
    expect(dots.x + dots.width).toBeGreaterThanOrEqual(area.x + area.width);
  });
});
