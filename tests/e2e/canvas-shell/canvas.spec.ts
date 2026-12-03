import { expect, test } from '@playwright/test';
import { DEMO, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

test.describe('画布：网格和滚动', () => {
  test('画布 16 行、一屏 32 列，格子大小随窗口变；画布总比最右边的卡和当前看到的地方多出一屏，滚到哪长到哪', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const tall = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 16 });
    await workbench.placeCard(DEMO.counter, { col: 40, row: 2, w: 4, h: 3 });
    const expectGrid = async (): Promise<void> => {
      const area = await workbench.areaBox();
      const colPx = (area.width - 8) / 32;
      // 一张 16 行高的卡从画布区顶上铺到底下，四周各留 4 像素边加半个间距
      await workbench.expectBox(workbench.card(tall.cardId), {
        x: area.x + 8,
        y: area.y + 8,
        width: 8 * colPx - 8,
        height: area.height - 16,
      });
      // 最右边的卡右边是第 44 列，再多出一屏 32 列
      await expect
        .poll(() => workbench.viewport.evaluate((element) => element.scrollWidth))
        .toBeCloseTo(8 + (44 + 32) * colPx, -1);
    };
    await expectGrid();
    await page.setViewportSize({ width: 1000, height: 600 });
    await expect.poll(async () => (await workbench.areaBox()).height).toBe(600);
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
  });

  test('横向滚动时底部浮出缩略滚动条，画着各张卡的位置；停下约 0.9 秒后隐去', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 40, row: 0, w: 6, h: 6 });
    const minimap = page.getByRole('scrollbar', { name: '整张画布：点或拖动来滚动' });
    const floating = minimap.locator('..');
    await expect(floating).toHaveAttribute('data-visible', 'false');
    await workbench.scrollTo(200);
    const scrolledAt = Date.now();
    await expect(floating).toHaveAttribute('data-visible', 'true');
    // 缩略图上的块按卡片在整张画布里的位置画：第 40 列那张卡画在 40 / 总列数 的地方
    const blocks = minimap.locator('i');
    await expect(blocks).toHaveCount(2);
    const columns = Math.round(
      ((await workbench.viewport.evaluate((element) => element.scrollWidth)) - 8) /
        (await workbench.cellSize()).colPx,
    );
    const track = await workbench.boxOf(minimap);
    const farBlock = await workbench.boxOf(blocks.nth(1));
    expect(farBlock.x - track.x).toBeCloseTo((40 / columns) * track.width, 0);
    expect(farBlock.width).toBeCloseTo((6 / columns) * track.width, 0);
    await expect(floating).toHaveAttribute('data-visible', 'false', { timeout: 3000 });
    const visibleMs = Date.now() - scrolledAt;
    expect(visibleMs).toBeGreaterThanOrEqual(800);
    expect(visibleMs).toBeLessThan(2000);
  });

  test('鼠标停在缩略滚动条上时它不隐去；点、拖它都能滚动画布', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 40, row: 0, w: 6, h: 6 });
    const minimap = page.getByRole('scrollbar', { name: '整张画布：点或拖动来滚动' });
    const floating = minimap.locator('..');
    await workbench.scrollTo(40);
    await expect(floating).toHaveAttribute('data-visible', 'true');
    const track = await workbench.boxOf(minimap);
    await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2, { steps: 4 });
    await page.waitForTimeout(1500);
    await expect(floating).toHaveAttribute('data-visible', 'true');

    const scrollWidth = await workbench.viewport.evaluate((element) => element.scrollWidth);
    const clientWidth = await workbench.viewport.evaluate((element) => element.clientWidth);
    await page.mouse.click(track.x + track.width / 2, track.y + track.height / 2);
    const afterClick = await workbench.scrollLeft();
    expect(afterClick).toBeCloseTo(scrollWidth / 2 - clientWidth / 2, -1);

    await workbench.drag(
      { x: track.x + track.width / 2, y: track.y + track.height / 2 },
      { x: track.x + 2, y: track.y + track.height / 2 },
    );
    expect(await workbench.scrollLeft()).toBe(0);
    await expect(floating).toHaveAttribute('data-visible', 'true');
    // 鼠标离开，它就隐去
    await page.mouse.move(track.x + track.width / 2, track.y - 200);
    await expect(floating).toHaveAttribute('data-visible', 'false');
  });

  test('鼠标滚轮在空白处竖着滚，转成画布横滚', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 40, row: 0, w: 6, h: 6 });
    const blank = await workbench.cellCenter({ col: 15, row: 10 });
    await page.mouse.move(blank.x, blank.y);
    await page.mouse.wheel(0, 120);
    await expect.poll(() => workbench.scrollLeft()).toBeGreaterThanOrEqual(100);
  });

  test('滚轮停在卡片内容上：内容还能竖着滚就滚内容，滚到头了转成画布横滚；按住 Shift 总是横滚画布', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 5 });
    await workbench.placeCard(DEMO.counter, { col: 40, row: 0, w: 6, h: 6 });
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    const lines = Array.from({ length: 60 }, (_, index) => `第 ${index + 1} 行`);
    await textbox.fill(lines.join('\n'));
    await textbox.evaluate((element) => {
      element.scrollTop = 0;
    });
    const textScrollTop = (): Promise<number> => textbox.evaluate((element) => element.scrollTop);
    const center = await workbench.centerOf(textbox);
    await page.mouse.move(center.x, center.y);
    await page.mouse.wheel(0, 100);
    await expect.poll(textScrollTop).toBeGreaterThan(0);
    expect(await workbench.scrollLeft()).toBe(0);

    await textbox.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const bottom = await textScrollTop();
    await page.mouse.wheel(0, 100);
    await expect.poll(() => workbench.scrollLeft()).toBeGreaterThan(0);
    expect(await textScrollTop()).toBe(bottom);

    await textbox.evaluate((element) => {
      element.scrollTop = 0;
    });
    const scrolledBefore = await workbench.scrollLeft();
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 100);
    await page.keyboard.up('Shift');
    await expect.poll(() => workbench.scrollLeft()).toBeGreaterThan(scrolledBefore);
    expect(await textScrollTop()).toBe(0);
  });

  test('按住画布空白处拖动，平移画布', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    await workbench.placeCard(DEMO.counter, { col: 40, row: 0, w: 6, h: 6 });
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

test.describe('画布：只剩一张没固定的卡', () => {
  test('空画布上新建的第一张卡铺满当前这一屏', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const cardId = await workbench.createCardByRightClick({ col: 3, row: 3 }, '便签');
    expect(await workbench.rectOf(cardId)).toEqual({ col: 0, row: 0, w: 32, h: 16 });
    const area = await workbench.areaBox();
    await workbench.expectBox(workbench.card(cardId), {
      x: area.x + 8,
      y: area.y + 8,
      width: area.width - 16,
      height: area.height - 16,
    });
    // 只有一张卡时没有缩放手柄
    await expect(workbench.card(cardId).locator('[data-edge]')).toHaveCount(0);
  });

  test('滚到别处后关掉一张卡、只剩一张没固定的卡时，它铺满当前这一屏', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const closing = await workbench.placeCard(DEMO.counter, { col: 30, row: 0, w: 8, h: 6 });
    const staying = await workbench.placeCard(DEMO.counter, { col: 40, row: 2, w: 6, h: 6 });
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(30 * colPx);
    await expect.poll(async () => (await workbench.canvas()).scrollCol).toBe(30);
    await workbench.cardButton(closing.cardId, '关闭这张卡').click();
    await expect(workbench.card(closing.cardId)).toHaveCount(0);
    await expect
      .poll(() => workbench.rectOf(staying.cardId))
      .toEqual({ col: 30, row: 0, w: 32, h: 16 });
    const area = await workbench.areaBox();
    await workbench.expectBox(workbench.card(staying.cardId), {
      x: area.x + 8,
      y: area.y + 8,
      width: area.width - 16,
      height: area.height - 16,
    });
  });

  // 滚动位置要停下 250 毫秒才记进画布模型，所以改布局的命令都带上视口此刻看到的那一列
  test('刚滚完就关掉一张卡，剩下那张卡也铺满当前看到的这一屏', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const closing = await workbench.placeCard(DEMO.counter, { col: 30, row: 0, w: 8, h: 6 });
    const staying = await workbench.placeCard(DEMO.counter, { col: 40, row: 2, w: 6, h: 6 });
    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(30 * colPx);
    await workbench.cardButton(closing.cardId, '关闭这张卡').click();
    await expect(workbench.card(closing.cardId)).toHaveCount(0);
    await expect
      .poll(() => workbench.rectOf(staying.cardId))
      .toEqual({ col: 30, row: 0, w: 32, h: 16 });
  });

  test('有固定区时，只剩一张没固定的卡按一屏减去固定区铺满', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const pinned = await workbench.placeCard(DEMO.counter, { col: 0, row: 0, w: 6, h: 6 });
    const closing = await workbench.placeCard(DEMO.counter, { col: 8, row: 0, w: 6, h: 6 });
    const staying = await workbench.placeCard(DEMO.counter, { col: 16, row: 2, w: 6, h: 6 });
    await workbench.cardButton(pinned.cardId, '固定').click();
    await expect.poll(async () => (await workbench.canvas()).scrollCol).toBe(6);
    await workbench.cardButton(closing.cardId, '关闭这张卡').click();
    await expect(workbench.card(closing.cardId)).toHaveCount(0);
    await expect
      .poll(() => workbench.rectOf(staying.cardId))
      .toEqual({ col: 6, row: 0, w: 26, h: 16 });
    expect(await workbench.rectOf(pinned.cardId)).toEqual({ col: 0, row: 0, w: 6, h: 6 });
    const area = await workbench.areaBox();
    const colPx = (area.width - 8) / 32;
    await workbench.expectBox(workbench.card(staying.cardId), {
      x: area.x + 4 + 6 * colPx + 4,
      y: area.y + 8,
      width: 26 * colPx - 8,
      height: area.height - 16,
    });
    await workbench.expectNoOverlap();
  });
});
