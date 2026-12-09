import { expect, test } from '@playwright/test';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 主题 token：页面底色 --oa-chrome，照 One Dark Pro Flat 的外框（#21252b）
const DARK_PAGE_BACKGROUND = 'rgb(33, 37, 43)';
// 编辑器框架的顶栏（需求 0012）；浏览器里没有红绿灯，画布名前的小方块从这里开始
const TITLEBAR_HEIGHT = 40;
const TILE_LEFT = 14;

test.describe('文案和外观', () => {
  test('中文环境：外壳和卡片夹具的文案都用中文', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expect(page.getByRole('region', { name: '画布' })).toBeVisible();
    await expect(page.getByText('画布上还没有卡片：在空白处点右键新增')).toBeVisible();
    const cardId = await workbench.createCardByRightClick({ x: 120, y: 120 }, '计数器');
    for (const name of ['新增页签', '放大', '关闭这张卡']) {
      await expect(workbench.cardButton(cardId, name)).toBeVisible();
    }
    await expect(
      workbench.card(cardId).getByRole('button', { name: '加一', exact: true }),
    ).toBeVisible();
  });

  test('深色主题；浏览器页面里也有 40 高的顶栏，画布名的小方块离窗口左边 14', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    await expect(page.locator('body')).toHaveCSS('background-color', DARK_PAGE_BACKGROUND);
    // 页面没有窗口按钮浮层：顶栏照样 40 高，画布区从它下面开始；没有红绿灯，小方块的圆心落在 x=24
    const titlebar = await workbench.boxOf(page.getByRole('banner'));
    expect(titlebar.height).toBe(TITLEBAR_HEIGHT);
    expect((await workbench.areaBox()).y).toBe(TITLEBAR_HEIGHT);
    const tile = await workbench.boxOf(
      page.getByRole('banner').locator('[data-canvas-title] > span').first(),
    );
    expect(tile.x).toBe(TILE_LEFT);
    await expect(page.getByRole('banner')).toHaveText('主页');
  });
});

test.describe('英文环境', () => {
  test.use({ locale: 'en-US' });

  test('浏览器语言不是中文时，外壳和卡片夹具的文案用英文', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    expect((await workbench.canvasList()).canvases.map((canvas) => canvas.name)).toEqual(['Home']);
    await expect(page.getByRole('region', { name: 'Canvas' })).toBeVisible();
    await expect(page.getByText('This canvas is empty. Right-click to add a card.')).toBeVisible();

    const point = await workbench.screenPointOf({ x: 120, y: 120 });
    await workbench.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Add card' });
    await expect(menu.getByRole('menuitem')).toHaveText([
      'Add card',
      'Unstack cards',
      'Arrange in a row',
      'Arrange in a grid',
    ]);
    await menu.getByRole('menuitem', { name: 'Add card' }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await workbench.canvas()).cards.length).toBe(1);
    const [note] = (await workbench.canvas()).cards;
    if (note === undefined) {
      throw new Error('没有新建出卡片');
    }
    const card = workbench.card(note.id);
    await expect(workbench.header(note.id)).toContainText('New tab');
    const grid = card.getByRole('group', { name: 'Choose a card' });
    // 按卡片类型 id 排：卡片夹具（alice.）在出厂插件的前面
    await expect(grid.getByRole('button')).toHaveText([
      'Card that fails to load',
      'Counter',
      'Faulty card',
      'Links',
      'Note',
      'Text',
      'Web page',
      'Agent conversation tree',
      'Agent chat box',
      'Files',
    ]);
    await workbench.clickGridTile(grid.getByRole('button', { name: 'Note', exact: true }));
    for (const name of ['Add tab', 'Maximize', 'Close card']) {
      await expect(card.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await workbench.fillWithoutScrolling(card.getByRole('textbox', { name: 'Note' }), 'draft');
    await expect(card.getByRole('button', { name: 'Save' })).toBeEnabled();

    await card.getByRole('button', { name: 'Maximize', exact: true }).click(WITHOUT_SCROLLING);
    await expect(workbench.header(note.id)).toContainText('Maximized · Esc to restore');
    await card.getByRole('button', { name: 'Restore', exact: true }).click(WITHOUT_SCROLLING);

    await card.getByRole('button', { name: 'Add tab', exact: true }).click(WITHOUT_SCROLLING);
    await expect(card.getByRole('tab', { name: 'New tab' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await workbench.clickGridTile(grid.getByRole('button', { name: 'Counter', exact: true }));
    await expect(card.getByRole('button', { name: 'Increment' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Close tab “Note”' })).toBeAttached();

    await card.getByRole('button', { name: 'Close card', exact: true }).click(WITHOUT_SCROLLING);
    const dialog = page.getByRole('alertdialog', { name: 'Close tabs with unsaved changes?' });
    await expect(dialog).toContainText('These tabs have unsaved changes that will be lost: Note');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click(WITHOUT_SCROLLING);
    await expect(card).toHaveCount(0);
  });

  test('英文环境的浮岛也用英文：几张卡、缩放比例、几张叠着（需求 0195）', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.counter, { x: 40, y: 40, w: 300, h: 200 });
    await workbench.placeCard(CARDS.note, { x: 200, y: 120, w: 300, h: 200 });
    const island = page.getByRole('toolbar', { name: 'Island' });
    await expect(island.locator('[data-zoom-level]')).toHaveAttribute('title', 'Zoom');
    await expect(island.getByTitle('Cards: 2')).toHaveText('2');
    await expect(island.getByTitle('2 stacked')).toHaveText('2stacked');
  });
});

test.describe('其他语言', () => {
  test.use({ locale: 'fr-FR' });

  test('浏览器语言既不是中文也不是英文时用英文', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expect(page.getByRole('region', { name: 'Canvas' })).toBeVisible();
    await expect(page.getByText('This canvas is empty. Right-click to add a card.')).toBeVisible();
  });
});
