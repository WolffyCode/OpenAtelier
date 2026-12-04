import { expect, test } from '@playwright/test';
import { CARD_GAP, DEMO, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 编辑器框架的顶栏高度和窄条宽度（需求 0012）
const TITLEBAR_HEIGHT = 40;
const RAIL_WIDTH = 48;

// 窄条直接画在外框上：贴着窗口左边，在顶栏下面、状态栏上面（需求 0012）

test.describe('图标栏和多张画布', () => {
  test('首次打开：只有一张空的「主页」，它是当前画布；设置图标悬停提示还没做，点了没有任何反应', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const list = await workbench.canvasList();
    expect(list.canvases).toEqual([expect.objectContaining({ name: '主页', icon: 'house' })]);
    expect(list.activeCanvasId).toBe(list.canvases[0]?.id);
    expect((await workbench.canvas()).cards).toEqual([]);
    await expect(page.getByText('画布上还没有卡片：在空白处点右键新增')).toBeVisible();
    // 设置图标只显示：不是按钮，读屏跳过；悬停提示还没做，点了什么都不会发生
    const settings = page.getByRole('navigation').locator('svg').last();
    await expect(settings).toBeVisible();
    expect(await page.getByRole('button').count()).toBe(list.canvases.length + 1);
    await settings.hover(WITHOUT_SCROLLING);
    await expect(page.getByRole('tooltip')).toHaveText('设置还没做');
    const before = await page.content();
    await settings.click({ ...WITHOUT_SCROLLING, force: true });
    expect(await page.content()).toBe(before);
    expect(await workbench.canvasList()).toEqual(list);
  });

  test('「主页」也能删：删掉最后一张，图标栏只剩「+」和设置，画布区写着「还没有画布」；点「新建画布」建「画布 1」', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rail = page.getByRole('navigation', { name: '画布列表' });
    await rail
      .getByRole('button', { name: '主页', exact: true })
      .click({ ...WITHOUT_SCROLLING, button: 'right' });
    await page.getByRole('menuitem', { name: /^删除画布/ }).click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.canvasList()).toEqual({ canvases: [], activeCanvasId: null });
    await expect(rail.getByRole('button')).toHaveCount(1);
    await expect(rail.getByRole('button', { name: '新建画布', exact: true })).toBeVisible();
    const area = page.getByRole('region', { name: '画布' });
    await expect(area).toContainText('还没有画布');
    await area.getByRole('button', { name: '新建画布', exact: true }).click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['画布 1']);
    await expect(page.getByText('画布上还没有卡片：在空白处点右键新增')).toBeVisible();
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

test.describe('窄条的样子', () => {
  test('直接画在外框上：48 宽、贴着窗口左边，没有底色、边框和圆角；第一个按钮跟第一张卡的顶边对齐', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 8, h: 6 });
    const rail = page.getByRole('navigation', { name: '画布列表' });
    const railBox = await workbench.boxOf(rail);
    expect(railBox.x).toBe(0);
    expect(railBox.y).toBe(TITLEBAR_HEIGHT);
    expect(railBox.width).toBe(RAIL_WIDTH);
    await expect(rail).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(rail).toHaveCSS('border-top-width', '0px');
    await expect(rail).toHaveCSS('border-top-left-radius', '0px');
    const firstButton = await workbench.boxOf(
      rail.getByRole('button', { name: '主页', exact: true }),
    );
    const cardBox = await workbench.boxOf(workbench.card(card.cardId));
    expect(firstButton.y).toBeCloseTo(cardBox.y, 0);
    expect(cardBox.y - (await workbench.areaBox()).y).toBeCloseTo(CARD_GAP, 0);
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
      .toEqual(['主页', '第二张']);
    const list = await workbench.canvasList();
    expect(list.activeCanvasId).toBe(list.canvases[1]?.id);
  });
});
