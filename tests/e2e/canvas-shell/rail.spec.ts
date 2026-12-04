import { expect, test } from '@playwright/test';
import { DEMO, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 卡片之间、卡片和画布区边上都隔 8 像素；图标栏也是一张卡，跟窗口边、跟第一列卡片之间同样隔这么多
const CARD_GAP_PX = 8;

test.describe('图标栏和多张画布', () => {
  test('首次打开：只有一张空的「画布 1」，它是当前画布；设置图标点了没有任何反应', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const list = await workbench.canvasList();
    expect(list.canvases.map((canvas) => canvas.name)).toEqual(['画布 1']);
    expect(list.activeCanvasId).toBe(list.canvases[0]?.id);
    expect((await workbench.canvas()).cards).toEqual([]);
    await expect(page.getByText('画布上还没有卡片：在空白处点右键新建')).toBeVisible();
    // 设置图标只显示：不是按钮，读屏跳过，点了什么都不会发生
    const settings = page.getByRole('navigation').locator('svg').last();
    await expect(settings).toBeVisible();
    expect(await page.getByRole('button').count()).toBe(list.canvases.length + 1);
    const before = await page.content();
    await settings.click({ ...WITHOUT_SCROLLING, force: true });
    expect(await page.content()).toBe(before);
    expect(await workbench.canvasList()).toEqual(list);
  });

  test('两张画布各摆卡片、各滚到不同位置，来回切换后互不影响', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = (await workbench.canvasList()).activeCanvasId;
    await workbench.createCard(DEMO.note, { col: 1, row: 1 });
    await workbench.createCard(DEMO.counter, { col: 40, row: 1 });
    await workbench.dispatchCanvas('scrollTo', { col: 20 });
    await workbench.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
    await expect.poll(async () => (await workbench.canvas()).cards.length).toBe(0);
    await workbench.createCard(DEMO.counter, { col: 3, row: 3 });
    await workbench.dispatchCanvasList('activateCanvas', { canvasId: first });
    await expect.poll(async () => (await workbench.canvas()).cards.length).toBe(2);
    await expect.poll(async () => (await workbench.canvas()).scrollCol).toBe(20);
    const viewportScroll = await page
      .locator('[data-canvas-viewport]')
      .evaluate((element) => element.scrollLeft);
    expect(viewportScroll).toBeGreaterThan(0);
  });
});

test.describe('图标栏是一张卡的样子', () => {
  test('四周留着跟卡片一样的间距，不贴窗口边；圆角、边框、底色都跟卡片一样', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const rail = page.getByRole('navigation', { name: '画布列表' });
    const railBox = await workbench.boxOf(rail);
    const cardBox = await workbench.boxOf(workbench.card(card.cardId));
    const windowHeight = await page.evaluate(() => window.innerHeight);
    expect(railBox.x).toBe(CARD_GAP_PX);
    expect(railBox.y).toBe(CARD_GAP_PX);
    expect(windowHeight - (railBox.y + railBox.height)).toBe(CARD_GAP_PX);
    expect(cardBox.x - (railBox.x + railBox.width)).toBeCloseTo(CARD_GAP_PX, 0);
    // 卡片的外观画在它的内层上
    const cardInner = workbench.card(card.cardId).locator(':scope > div').first();
    for (const property of ['border-radius', 'background-color', 'border-top-width']) {
      const cardValue = await cardInner.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property,
      );
      await expect(rail).toHaveCSS(property, cardValue);
    }
  });

  test('它不是一张真的卡：没有标题栏和那些按钮、没有缩放把手，按住拖动也不会动', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rail = page.getByRole('navigation', { name: '画布列表' });
    await expect(rail.locator('[data-card-header]')).toHaveCount(0);
    await expect(rail.locator('[data-edge]')).toHaveCount(0);
    for (const name of ['新增页签', '固定', '悬浮', '放大', '关闭这张卡']) {
      await expect(rail.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    const before = await workbench.boxOf(rail);
    const list = await workbench.canvasList();
    // 按住图标栏中间的空白处往右下拖
    const blank = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
    await workbench.drag(blank, { x: blank.x + 200, y: blank.y + 60 });
    await workbench.expectBox(rail, before);
    expect(await workbench.canvasList()).toEqual(list);
  });

  test('点「+」新建画布照常：填好名字回车，图标栏多一张画布并切过去', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await page.getByRole('button', { name: '新建画布', exact: true }).click(WITHOUT_SCROLLING);
    const editor = page.getByRole('dialog', { name: '新建画布' });
    await workbench.fillWithoutScrolling(editor.getByLabel('名字'), '第二张');
    await page.keyboard.press('Enter');
    await expect(editor).toHaveCount(0);
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['画布 1', '第二张']);
    const list = await workbench.canvasList();
    expect(list.activeCanvasId).toBe(list.canvases[1]?.id);
  });
});
