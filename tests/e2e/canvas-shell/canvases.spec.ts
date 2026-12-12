import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 画布、新建、排序、改名、删除都收进了浮岛的画布列表，左边的窄条没了（需求 0196）

test.describe('浮岛的画布列表和多张画布（需求 0196）', () => {
  test('首次打开：只有一张空的「主页」；浮岛写着「主页」，没有窄条；齿轮悬停写着快捷键，点了开设置、再点回来', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const list = await workbench.canvasList();
    expect(list.canvases).toEqual([expect.objectContaining({ name: '主页', icon: 'house' })]);
    expect(list.activeCanvasId).toBe(list.canvases[0]?.id);
    await expect(page.getByText('画布上还没有卡片：在空白处点右键新增')).toBeVisible();
    await expect(page.getByRole('navigation', { name: '画布列表' })).toHaveCount(0);
    await expect(workbench.islandCanvasButton).toContainText('主页');
    await expect(workbench.settingsGear).toHaveAttribute('title', '设置 ⌘,');
    await workbench.settingsGear.click(WITHOUT_SCROLLING);
    await expect(page.getByRole('region', { name: '设置' })).toBeVisible();
    await expect(workbench.settingsGear).toHaveAttribute('aria-current', 'true');
    await workbench.island.getByRole('button', { name: '回到「主页」' }).click(WITHOUT_SCROLLING);
    await expect(workbench.canvasArea).toBeVisible();
    await expect(page.getByRole('region', { name: '设置' })).toHaveCount(0);
    // 图标栏没了以后设置只能从齿轮和 ⌘, 进出：齿轮再点一次也关上、回到画布
    await workbench.settingsGear.click(WITHOUT_SCROLLING);
    await expect(page.getByRole('region', { name: '设置' })).toBeVisible();
    await workbench.settingsGear.click(WITHOUT_SCROLLING);
    await expect(page.getByRole('region', { name: '设置' })).toHaveCount(0);
    await expect(workbench.canvasArea).toBeVisible();
    await expect(workbench.settingsGear).not.toHaveAttribute('aria-current', 'true');
  });

  test('从列表切画布、上下拖排顺序；两张画布各有各的卡和镜头', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = (await workbench.canvasList()).activeCanvasId;
    await workbench.createCard(CARDS.note, { x: 40, y: 40 });
    await workbench.setCamera({ x: 800, y: 120, zoom: 0.8 });
    await workbench.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
    await expect.poll(async () => (await workbench.canvas()).cards.length).toBe(0);
    await workbench.createCard(CARDS.counter, { x: 120, y: 120 });
    await workbench.switchCanvasTo('主页');
    await expect.poll(async () => (await workbench.canvasList()).activeCanvasId).toBe(first);
    await expect.poll(async () => (await workbench.canvas()).cards.length).toBe(1);
    await expect.poll(() => workbench.camera()).toEqual({ x: 800, y: 120, zoom: 0.8 });

    await workbench.openCanvasList();
    const lower = await workbench.boxOf(workbench.canvasRow('第二张'));
    const from = await workbench.centerOf(workbench.canvasRow('主页'));
    await workbench.drag(from, { x: from.x, y: lower.y + lower.height - 2 });
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['第二张', '主页']);
    expect((await workbench.canvasList()).activeCanvasId).toBe(first);
  });

  test('删掉有卡的画布不弹确认，底部提示 10 秒内能撤销；撤销后卡都回来', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const home = (await workbench.canvasList()).activeCanvasId;
    const card = await workbench.createCard(CARDS.counter, { x: 40, y: 40 });
    await workbench.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
    await workbench.switchCanvasTo('主页');
    await workbench.openCanvasList();
    await workbench.canvasRow('主页').click({ ...WITHOUT_SCROLLING, button: 'right' });
    await page.getByRole('menuitem', { name: /^删除画布/ }).click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect(workbench.toast('删除了画布「主页」和上面 1 张卡')).toBeVisible();
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['第二张']);
    await page.getByRole('button', { name: '撤销' }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await workbench.canvasList()).activeCanvasId).toBe(home);
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['主页', '第二张']);
    await expect(workbench.card(card.cardId)).toBeVisible();
  });

  test('「主页」也能删：删光了浮岛写「没有画布」，画布区写着「还没有画布」；点「新建画布」建「画布 1」', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.openCanvasList();
    await workbench.canvasRow('主页').click({ ...WITHOUT_SCROLLING, button: 'right' });
    await page.getByRole('menuitem', { name: /^删除画布/ }).click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.canvasList()).toEqual({ canvases: [], activeCanvasId: null });
    await expect(workbench.islandCanvasButton).toContainText('没有画布');
    const area = page.getByRole('region', { name: '画布' });
    await expect(area).toContainText('还没有画布');
    await area.getByRole('button', { name: '新建画布', exact: true }).click(WITHOUT_SCROLLING);
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['画布 1']);
  });

  test('列表底下「新建画布」：建「画布 2」并切过去，弹出起名的面板；填好名字回车就改成它', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.openCanvasList();
    await workbench.canvasListPanel
      .getByRole('button', { name: '新建画布', exact: true })
      .click(WITHOUT_SCROLLING);
    const editor = page.getByRole('dialog', { name: '新建画布' });
    await expect(editor).toBeVisible();
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['主页', '画布 2']);
    await workbench.fillWithoutScrolling(editor.getByLabel('名字'), '第二张');
    await page.keyboard.press('Enter');
    await expect(editor).toHaveCount(0);
    await expect
      .poll(async () => (await workbench.canvasList()).canvases.map((canvas) => canvas.name))
      .toEqual(['主页', '第二张']);
    await expect(workbench.islandCanvasButton).toContainText('第二张');
  });
});
