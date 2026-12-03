import { expect, test } from '@playwright/test';
import { DEMO, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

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
    await settings.click({ force: true });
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
