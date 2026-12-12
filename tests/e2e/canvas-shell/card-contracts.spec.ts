import { expect, test } from '@openatelier/testkit/e2e';
import {
  CARDS,
  CARD_GRID_NAMES,
  WITHOUT_SCROLLING,
  WorkbenchPage,
  expectRectNear,
} from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

test.describe('卡片夹具：便签和计数器', () => {
  test('测试构建里装着卡片夹具和测试钩子', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    expect(await page.evaluate(() => globalThis.openatelierTest !== undefined)).toBe(true);
    const cardId = await workbench.createBlankCardByRightClick({ x: 200, y: 200 });
    await expect(workbench.cardTypeGrid(cardId).getByRole('button')).toHaveText(CARD_GRID_NAMES);
  });

  test('便签：能输入文字；改过没保存时页签上有未保存标记，保存后标记消失，这时关闭要确认', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 388, h: 308 });
    await workbench.placeCard(CARDS.counter, { x: 480, y: 0, w: 308, h: 228 });
    const card = workbench.card(note.cardId);
    const textbox = card.getByRole('textbox', { name: '便签' });
    const save = card.getByRole('button', { name: '保存' });
    await expect(workbench.dirtyMarkers(note.cardId)).toHaveCount(0);
    await expect(save).toBeDisabled();
    await textbox.click(WITHOUT_SCROLLING);
    await page.keyboard.type('周会纪要');
    await page.keyboard.press('Enter');
    await page.keyboard.type('第二行');
    await expect(textbox).toHaveValue('周会纪要\n第二行');
    expect(await workbench.tabState(note.tabId)).toEqual({ draft: '周会纪要\n第二行', saved: '' });
    await expect(workbench.dirtyMarkers(note.cardId)).toHaveCount(1);

    await save.click(WITHOUT_SCROLLING);
    await expect(workbench.dirtyMarkers(note.cardId)).toHaveCount(0);
    await expect(save).toBeDisabled();
    expect(await workbench.tabState(note.tabId)).toEqual({
      draft: '周会纪要\n第二行',
      saved: '周会纪要\n第二行',
    });
    // 标题是保存过的第一行
    await expect(workbench.header(note.cardId)).toContainText('周会纪要');

    // 再改一次：又有未保存的改动，关闭要确认；取消后保存，再关就不用确认
    await workbench.fillWithoutScrolling(textbox, '周会纪要\n第二行！');
    await expect(workbench.dirtyMarkers(note.cardId)).toHaveCount(1);
    await workbench.cardButton(note.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    const dialog = page.getByRole('alertdialog', { name: '关闭有未保存改动的页签？' });
    await expect(dialog).toContainText('周会纪要');
    await dialog.getByRole('button', { name: '取消' }).click(WITHOUT_SCROLLING);
    await expect(workbench.card(note.cardId)).toHaveCount(1);
    await save.click(WITHOUT_SCROLLING);
    await workbench.cardButton(note.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect(workbench.card(note.cardId)).toHaveCount(0);
  });

  test('计数器：加一、减一，显示当前数字', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const counter = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await workbench.placeCard(CARDS.note, { x: 400, y: 0, w: 308, h: 228 });
    const card = workbench.card(counter.cardId);
    const plusOne = card.getByRole('button', { name: '加一', exact: true });
    const minusOne = card.getByRole('button', { name: '减一', exact: true });
    await plusOne.click(WITHOUT_SCROLLING);
    await plusOne.click(WITHOUT_SCROLLING);
    await plusOne.click(WITHOUT_SCROLLING);
    await minusOne.click(WITHOUT_SCROLLING);
    await expect(card.getByRole('status', { name: '计数器' })).toHaveText('2');
    expect(await workbench.tabState(counter.tabId)).toEqual({ count: 2 });
    await expect(workbench.header(counter.cardId)).toContainText('2');
  });

  test('计数器：标题栏右键菜单里有它加的「清零」', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const counter = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await workbench.placeCard(CARDS.note, { x: 400, y: 0, w: 308, h: 228 });
    await workbench.dispatchTab(counter.tabId, 'increment', {});
    await workbench.dispatchTab(counter.tabId, 'increment', {});
    await expect(workbench.card(counter.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '2',
    );
    const grab = await workbench.grabPoint(counter.cardId);
    await workbench.page.mouse.click(grab.x, grab.y, { button: 'right' });
    await page.getByRole('menu').getByRole('menuitem', { name: '清零' }).click(WITHOUT_SCROLLING);
    await expect(workbench.card(counter.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '0',
    );
    expect(await workbench.tabState(counter.tabId)).toEqual({ count: 0 });
  });

  test('计数器：卡片有焦点时按 +、- 加减；焦点在别的卡、在输入框里时不加减', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const counter = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    const note = await workbench.placeCard(CARDS.note, { x: 400, y: 0, w: 308, h: 228 });
    const count = workbench.card(counter.cardId).getByRole('status', { name: '计数器' });
    await count.click(WITHOUT_SCROLLING);
    await expect(workbench.card(counter.cardId)).toHaveAttribute('data-focused', 'true');
    await page.keyboard.type('+');
    await page.keyboard.type('+');
    await page.keyboard.type('+');
    await page.keyboard.type('-');
    await expect(count).toHaveText('2');
    expect(await workbench.tabState(counter.tabId)).toEqual({ count: 2 });

    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    await textbox.click(WITHOUT_SCROLLING);
    await expect(workbench.card(counter.cardId)).toHaveAttribute('data-focused', 'false');
    await page.keyboard.type('+-');
    await expect(textbox).toHaveValue('+-');
    expect(await workbench.tabState(counter.tabId)).toEqual({ count: 2 });
  });
});

test.describe('卡片夹具：错误隔离', () => {
  test('视图渲染出错：只有这个页签显示「内容出错了」和「重试」，标题栏、拖动、关闭和别的卡照常', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const faulty = await workbench.placeCard(CARDS.faulty, { x: 0, y: 0, w: 388, h: 228 });
    const counter = await workbench.placeCard(CARDS.counter, { x: 480, y: 0, w: 308, h: 228 });
    const card = workbench.card(faulty.cardId);
    await card.getByRole('button', { name: '视图出错' }).click(WITHOUT_SCROLLING);
    const notice = card.getByRole('alert');
    await expect(notice).toContainText('内容出错了');
    await expect(notice.getByRole('button', { name: '重试' })).toBeVisible();
    await expect
      .poll(() => workbench.errors())
      .toContainEqual(expect.stringContaining('视图渲染出错了'));
    // 视图还是坏的：重试后照样显示出错，再记一条错误
    const errorCount = (await workbench.errors()).length;
    await notice.getByRole('button', { name: '重试' }).click(WITHOUT_SCROLLING);
    await expect(card.getByRole('alert')).toContainText('内容出错了');
    await expect.poll(async () => (await workbench.errors()).length).toBeGreaterThan(errorCount);

    // 标题栏照常：标题、拖动
    await expect(workbench.header(faulty.cardId)).toContainText('出错卡');
    await workbench.dragCardBy(faulty.cardId, { x: 0, y: 320 });
    await expect.poll(async () => (await workbench.rectOf(faulty.cardId)).y).toBeGreaterThan(0);
    expectRectNear(await workbench.rectOf(faulty.cardId), { x: 0, y: 320, w: 388, h: 228 });
    // 别的卡照常
    await workbench
      .card(counter.cardId)
      .getByRole('button', { name: '加一', exact: true })
      .click(WITHOUT_SCROLLING);
    await expect(workbench.card(counter.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '1',
    );
    await expect(workbench.card(counter.cardId).getByRole('alert')).toHaveCount(0);
    // 关闭照常
    await workbench.cardButton(faulty.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.card(faulty.cardId)).toHaveCount(0);
  });

  test('页签的标题、图标算不出来：用卡片类型的名字和图标，记一条错误，页签照常', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const faulty = await workbench.placeCard(CARDS.faulty, { x: 0, y: 0, w: 548, h: 228 });
    await workbench.placeCard(CARDS.counter, { x: 640, y: 0, w: 308, h: 228 });
    const card = workbench.card(faulty.cardId);
    await card.getByRole('button', { name: '标题出错' }).click(WITHOUT_SCROLLING);
    await card.getByRole('button', { name: '图标出错' }).click(WITHOUT_SCROLLING);
    expect(await workbench.tabState(faulty.tabId)).toEqual({ brokenParts: ['title', 'icon'] });
    await expect
      .poll(() => workbench.errors())
      .toEqual(
        expect.arrayContaining([
          expect.stringContaining(`页签 ${faulty.tabId} 的 tab.title 出错了`),
          expect.stringContaining(`页签 ${faulty.tabId} 的 tab.icon 出错了`),
        ]),
      );
    const header = workbench.header(faulty.cardId);
    await expect(header).toContainText('出错卡');
    await expect(header.locator('svg[data-icon="bug"]')).toHaveCount(1);
    // 加一个页签后，页签条上它照样显示卡片类型的名字和图标
    await workbench.addTab(faulty.cardId, CARDS.counter);
    const faultyTab = workbench.tabButton(faulty.tabId);
    await expect(faultyTab).toHaveText('出错卡');
    await expect(faultyTab.locator('svg[data-icon="bug"]')).toHaveCount(1);
    await faultyTab.click(WITHOUT_SCROLLING);
    await expect(card.getByRole('button', { name: '视图出错' })).toBeEnabled();
  });

  test('「有没有未保存的改动」算不出来：按有处理，页签上有未保存标记，关闭时照样确认', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const faulty = await workbench.placeCard(CARDS.faulty, { x: 0, y: 0, w: 548, h: 228 });
    await workbench.placeCard(CARDS.counter, { x: 640, y: 0, w: 308, h: 228 });
    await expect(workbench.dirtyMarkers(faulty.cardId)).toHaveCount(0);
    await workbench
      .card(faulty.cardId)
      .getByRole('button', { name: '未保存标记出错' })
      .click(WITHOUT_SCROLLING);
    await expect(workbench.dirtyMarkers(faulty.cardId)).toHaveCount(1);
    await expect
      .poll(() => workbench.errors())
      .toContainEqual(expect.stringContaining(`页签 ${faulty.tabId} 的 tab.isDirty 出错了`));
    await workbench.cardButton(faulty.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    const dialog = page.getByRole('alertdialog', { name: '关闭有未保存改动的页签？' });
    await expect(dialog).toContainText('出错卡');
    await dialog.getByRole('button', { name: '取消' }).click(WITHOUT_SCROLLING);
    await expect(workbench.card(faulty.cardId)).toHaveCount(1);
    await workbench.cardButton(faulty.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await dialog.getByRole('button', { name: '关闭' }).click(WITHOUT_SCROLLING);
    await expect(workbench.card(faulty.cardId)).toHaveCount(0);
  });

  test('模型创建出错：这个页签显示「内容出错了」，标题栏用卡片类型的名字，关闭照常', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await workbench.placeCard(CARDS.note, { x: 400, y: 0, w: 308, h: 228 });
    const cardId = await workbench.createCardByRightClick({ x: 800, y: 0 }, '建不起来的卡');
    const card = workbench.card(cardId);
    const tabId = (await workbench.cardState(cardId)).activeTabId;
    await expect.poll(async () => (await workbench.tab(tabId))?.status).toBe('failed');
    await expect(card.getByRole('alert')).toContainText('内容出错了');
    await expect(workbench.header(cardId)).toContainText('建不起来的卡');
    await expect(workbench.header(cardId).locator('svg[data-icon="alert"]')).toHaveCount(1);
    await expect
      .poll(() => workbench.errors())
      .toContainEqual(expect.stringContaining(`页签 ${tabId} 的内容建不起来`));
    // 重试还是建不起来，再记一条
    const errorCount = (await workbench.errors()).length;
    await card.getByRole('button', { name: '重试' }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await workbench.errors()).length).toBe(errorCount + 1);
    await expect(card.getByRole('alert')).toContainText('内容出错了');
    // 别的卡照常
    await expect(page.getByRole('status', { name: '计数器' })).toHaveText('0');
    await workbench.cardButton(cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(card).toHaveCount(0);
  });

  test('暂停、恢复出错：记一条错误，页签照常', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const faulty = await workbench.placeCard(CARDS.faulty, { x: 0, y: 0, w: 548, h: 228 });
    await workbench.placeCard(CARDS.counter, { x: 640, y: 0, w: 308, h: 228 });
    const card = workbench.card(faulty.cardId);
    await card.getByRole('button', { name: '暂停和恢复出错' }).click(WITHOUT_SCROLLING);
    // 加一个页签：出错卡不再是当前页签，暂停时出错
    await workbench.addTabByButton(faulty.cardId, '计数器');
    await expect
      .poll(() => workbench.errors())
      .toContainEqual(expect.stringContaining(`模型 ${faulty.tabId} 的 deactivate() 出错了`));
    expect(await workbench.tab(faulty.tabId)).toEqual({
      status: 'ready',
      state: { brokenParts: ['activate'] },
      isActive: false,
    });
    // 切回来：恢复时出错，页签照常显示、照常能用
    await workbench.tabButton(faulty.tabId).click(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.errors())
      .toContainEqual(expect.stringContaining(`模型 ${faulty.tabId} 的 activate() 出错了`));
    expect(await workbench.isTabActive(faulty.tabId)).toBe(true);
    await expect(card.getByRole('button', { name: '视图出错' })).toBeVisible();
    await card.getByRole('button', { name: '未保存标记出错' }).click(WITHOUT_SCROLLING);
    expect(await workbench.tabState(faulty.tabId)).toEqual({
      brokenParts: ['activate', 'dirty'],
    });
    await expect(card.getByRole('alert')).toHaveCount(0);
  });
});
