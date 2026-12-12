import { expect, test } from '@openatelier/testkit/e2e';
import {
  CARDS,
  CARD_GRID_NAMES,
  WITHOUT_SCROLLING,
  WorkbenchPage,
  expectRectNear,
} from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 页签拖出来变成的新卡，指针落在它左上角往右下这么远（照 workbench 拖页签的 GRAB_OFFSET）
const TAB_GRAB = { x: 24, y: 16 };

// 页面上记「最近一次右键有没有被拦下」用的键
const CONTEXT_MENU_PREVENTED = 'openatelierE2eContextMenuPrevented';

test.describe('页签：新增和切换', () => {
  test('标题栏的「+」不弹菜单，直接加一个空白页签并切过去；点宫格的一格，它原地变成那种卡片', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 388, h: 308 });
    await workbench.placeCard(CARDS.counter, { x: 480, y: 0, w: 308, h: 228 });
    await workbench.cardButton(note.cardId, '新增页签').click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.componentsOf(note.cardId)).toEqual([CARDS.note, 'blank']);
    await expect(page.getByRole('menu')).toHaveCount(0);
    const blankTabId = (await workbench.cardState(note.cardId)).activeTabId;
    const strip = workbench.card(note.cardId).getByRole('tablist');
    await expect(strip.getByRole('tab')).toHaveCount(2);
    const selected = strip.getByRole('tab', { selected: true });
    await expect(selected).toHaveAttribute('data-tab-id', blankTabId);
    await expect(selected).toHaveAttribute('title', '新页签');
    await expect(workbench.cardTypeGrid(note.cardId).getByRole('button')).toHaveText(
      CARD_GRID_NAMES,
    );
    await workbench.chooseCardType(note.cardId, '计数器');
    expect(await workbench.componentsOf(note.cardId)).toEqual([CARDS.note, CARDS.counter]);
    const card = await workbench.cardState(note.cardId);
    expect(card.tabs[1]?.id).toBe(blankTabId);
    expect(card.activeTabId).toBe(blankTabId);
    await expect(workbench.card(note.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '0',
    );
  });

  test('页签的右键菜单（需求 0075）：标题栏空白处出当前页签的，分卡片的操作 → 页签自己的 → 关闭；右键哪个页签就是哪个的，「关闭其他页签」只留它', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const counter = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 388, h: 308 });
    await workbench.placeCard(CARDS.note, { x: 480, y: 0, w: 308, h: 228 });
    const grab = await workbench.grabPoint(counter.cardId);
    await workbench.page.mouse.click(grab.x, grab.y, { button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText([
      /^新增页签/u,
      /^重命名页签…/u,
      '联动设置…',
      /^放大/u,
      '清零',
      /^关闭页签/u,
      '关闭这张卡⇧⌘W',
    ]);
    await menu.getByRole('menuitem', { name: /^新增页签/u }).click(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.componentsOf(counter.cardId))
      .toEqual([CARDS.counter, 'blank']);
    // 当前页签换成了空白页签；右键计数器那个页签，出的还是它自己的菜单，多了「关闭其他页签」
    await workbench.tabButton(counter.tabId).click({ ...WITHOUT_SCROLLING, button: 'right' });
    await expect(menu.getByRole('menuitem', { name: '清零' })).toBeVisible();
    await menu.getByRole('menuitem', { name: '关闭其他页签' }).click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.componentsOf(counter.cardId)).toEqual([CARDS.counter]);
    await expect(menu).toHaveCount(0);
  });

  test('页签右键「重命名页签…」（需求 0129）：页签原地改名，页签条、菜单、联动面板都写新名字；「恢复原名」变回去', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const links = await workbench.placeCard(CARDS.links, { x: 0, y: 0, w: 468, h: 308 });
    await workbench.addTab(links.cardId, CARDS.counter);
    const linksTab = workbench.tabButton(links.tabId);
    const menu = page.getByRole('menu');
    await linksTab.click({ ...WITHOUT_SCROLLING, button: 'right' });
    await menu.getByRole('menuitem', { name: /^重命名页签…/u }).click(WITHOUT_SCROLLING);
    const nameField = workbench.card(links.cardId).getByRole('textbox', { name: '页签的名字' });
    await expect(nameField).toBeFocused();
    await page.keyboard.type('周报');
    await page.keyboard.press('Enter');
    await expect(nameField).toHaveCount(0);
    await expect(linksTab).toHaveAttribute('title', '周报（原名：链接）');

    await workbench.cardButton(links.cardId, '联动').click(WITHOUT_SCROLLING);
    const section = page
      .getByRole('dialog', { name: '联动' })
      .locator(`[data-link-section="${links.tabId}"]`);
    await expect(section).toContainText('周报');
    await expect(section).toContainText('原名 链接');
    await page.keyboard.press('Escape');

    await linksTab.click({ ...WITHOUT_SCROLLING, button: 'right' });
    await expect(menu).toHaveAttribute('aria-label', '「周报」的菜单');
    await menu.getByRole('menuitem', { name: '恢复原名「链接」' }).click(WITHOUT_SCROLLING);
    await expect(linksTab).toHaveAttribute('title', '链接');
    const { cards } = await workbench.canvas();
    const restored = cards.flatMap((card) => card.tabs).find((tab) => tab.id === links.tabId);
    expect(restored?.kind === 'content' ? restored.alias : undefined).toBeUndefined();
  });

  test('卡片内容里组件没处理的地方右键：不出菜单，浏览器自带的也拦下（需求 0075）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const counter = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 388, h: 308 });
    await page.evaluate((key) => {
      // 挂在 window 上：工作台在 document 上拦，冒泡到这里时已经有结果了
      window.addEventListener('contextmenu', (event) =>
        Reflect.set(window, key, event.defaultPrevented),
      );
    }, CONTEXT_MENU_PREVENTED);
    const output = workbench.card(counter.cardId).getByRole('status', { name: '计数器' });
    await output.click({ ...WITHOUT_SCROLLING, button: 'right' });
    expect(await page.evaluate((key) => Reflect.get(window, key), CONTEXT_MENU_PREVENTED)).toBe(
      true,
    );
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('空白页签跟别的页签一样：拖进别的卡、再拖出来变成一张卡，关掉不用确认', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 388, h: 308 });
    const target = await workbench.placeCard(CARDS.counter, { x: 560, y: 0, w: 388, h: 228 });
    await workbench.cardButton(source.cardId, '新增页签').click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.componentsOf(source.cardId)).toEqual([CARDS.note, 'blank']);
    const blankTabId = (await workbench.cardState(source.cardId)).activeTabId;

    // 拖进别的卡的标题栏：成为那张卡的当前页签
    await workbench.mergeTabInto(blankTabId, target.cardId);
    await expect.poll(() => workbench.cardIdOfTab(blankTabId)).toBe(target.cardId);
    expect(await workbench.componentsOf(target.cardId)).toEqual([CARDS.counter, 'blank']);
    expect((await workbench.cardState(target.cardId)).activeTabId).toBe(blankTabId);

    // 拖出来：变成一张空白卡，想要的是空白卡的 8 × 8
    const to = { x: 200, y: 400 };
    await workbench.drag(
      await workbench.centerOf(workbench.tabButton(blankTabId)),
      await workbench.screenPointOf(to),
    );
    await expect.poll(() => workbench.cardIdOfTab(blankTabId)).not.toBe(target.cardId);
    const detachedCardId = await workbench.cardIdOfTab(blankTabId);
    if (detachedCardId === undefined) {
      throw new Error('空白页签不见了');
    }
    const size = await workbench.pixelSizeOf({ w: 8, h: 8 });
    expectRectNear(await workbench.rectOf(detachedCardId), {
      x: to.x - TAB_GRAB.x,
      y: to.y - TAB_GRAB.y,
      ...size,
    });
    await expect(workbench.cardTypeGrid(detachedCardId)).toBeVisible();

    // 关掉：没有确认框
    await workbench.cardButton(detachedCardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.card(detachedCardId)).toHaveCount(0);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });

  test('点页签切换；页签上显示组件给的标题、图标', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 468, h: 308 });
    await workbench.placeCard(CARDS.counter, { x: 560, y: 0, w: 308, h: 228 });
    const counterTabId = await workbench.addTab(card.cardId, CARDS.counter);
    const counterTab = workbench.tabButton(counterTabId);
    const noteTab = workbench.tabButton(card.tabId);
    await expect(counterTab).toHaveAttribute('aria-selected', 'true');
    await workbench
      .card(card.cardId)
      .getByRole('button', { name: '加一', exact: true })
      .click(WITHOUT_SCROLLING);
    await workbench
      .card(card.cardId)
      .getByRole('button', { name: '加一', exact: true })
      .click(WITHOUT_SCROLLING);
    // 计数器的标题是当前的数字，图标是计算器；便签没保存过时标题是「便签」
    await expect(counterTab).toHaveText('2');
    await expect(counterTab.locator('svg[data-icon="checks"]')).toHaveCount(1);
    await expect(noteTab).toHaveText('便签');
    await expect(noteTab.locator('svg[data-icon="note"]')).toHaveCount(1);

    await noteTab.click(WITHOUT_SCROLLING);
    await expect(noteTab).toHaveAttribute('aria-selected', 'true');
    await expect(counterTab).toHaveAttribute('aria-selected', 'false');
    expect((await workbench.cardState(card.cardId)).activeTabId).toBe(card.tabId);
    await expect(workbench.card(card.cardId).getByRole('textbox', { name: '便签' })).toBeVisible();
    await expect(workbench.card(card.cardId).getByRole('status', { name: '计数器' })).toHaveCount(
      0,
    );

    const textbox = workbench.card(card.cardId).getByRole('textbox', { name: '便签' });
    await workbench.fillWithoutScrolling(textbox, '购物清单\n牛奶');
    await workbench
      .card(card.cardId)
      .getByRole('button', { name: '保存' })
      .click(WITHOUT_SCROLLING);
    await expect(noteTab).toHaveText('购物清单');
  });
});

test.describe('页签：关闭', () => {
  test('关闭页签：有未保存的改动时先确认，取消就不关，确认才关', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 468, h: 308 });
    await workbench.placeCard(CARDS.counter, { x: 560, y: 0, w: 308, h: 228 });
    await workbench.fillWithoutScrolling(
      workbench.card(card.cardId).getByRole('textbox', { name: '便签' }),
      '草稿',
    );
    const counterTabId = await workbench.addTab(card.cardId, CARDS.counter);
    await expect(workbench.dirtyMarkers(card.cardId)).toHaveCount(1);
    await workbench
      .card(card.cardId)
      .getByRole('button', { name: '关闭页签「便签」' })
      .click(WITHOUT_SCROLLING);
    const dialog = page.getByRole('alertdialog', { name: '关闭有未保存改动的页签？' });
    await expect(dialog).toContainText('便签');
    await dialog.getByRole('button', { name: '取消' }).click(WITHOUT_SCROLLING);
    await expect(dialog).toHaveCount(0);
    expect(await workbench.tabIdsOf(card.cardId)).toEqual([card.tabId, counterTabId]);
    expect(await workbench.tabState(card.tabId)).toEqual({ draft: '草稿', saved: '' });

    await workbench
      .card(card.cardId)
      .getByRole('button', { name: '关闭页签「便签」' })
      .click(WITHOUT_SCROLLING);
    await dialog.getByRole('button', { name: '关闭' }).click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.tabIdsOf(card.cardId)).toEqual([counterTabId]);
    expect(await workbench.tab(card.tabId)).toBeUndefined();
    // 只剩一个页签时不画页签条，只显示图标和标题
    await expect(workbench.card(card.cardId).getByRole('tablist')).toHaveCount(0);
  });

  test('没有未保存改动的页签直接关；卡里最后一个页签关掉，卡也一起关掉', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 468, h: 308 });
    const other = await workbench.placeCard(CARDS.counter, { x: 560, y: 0, w: 308, h: 228 });
    await workbench.placeCard(CARDS.counter, { x: 960, y: 0, w: 308, h: 228 });
    const secondTabId = await workbench.addTab(card.cardId, CARDS.counter);
    await workbench
      .card(card.cardId)
      .getByRole('button', { name: '关闭页签「0」' })
      .first()
      .click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect.poll(() => workbench.tabIdsOf(card.cardId)).toEqual([secondTabId]);
    // 卡里只剩一个页签时标题栏没有页签的关闭按钮，最后一个页签用画布命令关
    await workbench.dispatchCanvas('closeTab', { tabId: secondTabId });
    await expect(workbench.card(card.cardId)).toHaveCount(0);
    expect((await workbench.canvas()).cards.map((each) => each.id)).not.toContain(card.cardId);
    expect(await workbench.tab(secondTabId)).toBeUndefined();
    expect(await workbench.rectOf(other.cardId)).toEqual({ x: 560, y: 0, w: 308, h: 228 });
  });
});

test.describe('页签：拖动', () => {
  test('把页签拖出标题栏放在画布空白处：变成一张新卡，指针落在新卡标题栏左边一点，按卡片类型想要的大小', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 468, h: 308 });
    await workbench.placeCard(CARDS.counter, { x: 800, y: 0, w: 308, h: 228 });
    const counterTabId = await workbench.addTab(source.cardId, CARDS.counter);
    await workbench.dispatchTab(counterTabId, 'increment', {});
    const from = await workbench.centerOf(workbench.tabButton(counterTabId));
    const toWorld = { x: 480, y: 300 };
    const to = await workbench.screenPointOf(toWorld);
    await workbench.page.mouse.move(from.x, from.y);
    await workbench.page.mouse.down();
    await workbench.page.mouse.move(to.x, to.y, { steps: 8 });
    await expect(workbench.tabButton(counterTabId)).toHaveAttribute('data-lifted', 'true');
    const size = await workbench.pixelSizeOf({ w: 8, h: 8 });
    const expected = { x: toWorld.x - TAB_GRAB.x, y: toWorld.y - TAB_GRAB.y, ...size };
    await workbench.expectBox(workbench.dropPreview, () => workbench.screenBoxOf(expected));
    await workbench.page.mouse.up();
    await expect.poll(() => workbench.cardIdOfTab(counterTabId)).not.toBe(source.cardId);
    const newCardId = await workbench.cardIdOfTab(counterTabId);
    if (newCardId === undefined) {
      throw new Error('页签不见了');
    }
    const newCard = await workbench.cardState(newCardId);
    expectRectNear(await workbench.rectOf(newCardId), expected);
    expect(newCard.tabs.map((tab) => tab.id)).toEqual([counterTabId]);
    expect(newCard.activeTabId).toBe(counterTabId);
    expect(await workbench.tabIdsOf(source.cardId)).toEqual([source.tabId]);
    expect(await workbench.tabState(counterTabId)).toEqual({ count: 1 });
    await workbench.expectCardAt(newCardId, await workbench.rectOf(newCardId));
    await expect(workbench.card(newCardId).getByRole('status', { name: '计数器' })).toHaveText('1');
  });

  test('把页签拖到别的卡的标题栏：它挪进那张卡，成为那张卡的当前页签', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 468, h: 308 });
    const target = await workbench.placeCard(CARDS.counter, { x: 560, y: 0, w: 388, h: 228 });
    const movingTabId = await workbench.addTab(source.cardId, CARDS.counter);
    await workbench.dispatchTab(movingTabId, 'increment', {});
    await workbench.dispatchTab(movingTabId, 'increment', {});
    await workbench.mergeTabInto(movingTabId, target.cardId);
    await expect.poll(() => workbench.cardIdOfTab(movingTabId)).toBe(target.cardId);
    const merged = await workbench.cardState(target.cardId);
    expect(merged.tabs.map((tab) => tab.id)).toEqual([target.tabId, movingTabId]);
    expect(merged.activeTabId).toBe(movingTabId);
    expect(await workbench.tabIdsOf(source.cardId)).toEqual([source.tabId]);
    await expect(workbench.tabButton(movingTabId)).toHaveAttribute('aria-selected', 'true');
    await expect(workbench.card(target.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '2',
    );
  });

  test('页签挪走后原来那张卡没页签了，原卡消失', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    const target = await workbench.placeCard(CARDS.counter, { x: 400, y: 0, w: 308, h: 228 });
    await workbench.placeCard(CARDS.counter, { x: 800, y: 0, w: 308, h: 228 });
    await workbench.dispatchCanvas('moveTab', {
      tabId: source.tabId,
      to: { kind: 'card', cardId: target.cardId },
    });
    await expect(workbench.card(source.cardId)).toHaveCount(0);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([target.tabId, source.tabId]);
    expect((await workbench.cardState(target.cardId)).activeTabId).toBe(source.tabId);
  });

  test('在自己的标题栏里拖动页签调整顺序', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 708, h: 308 });
    await workbench.placeCard(CARDS.counter, { x: 800, y: 0, w: 308, h: 228 });
    const secondTabId = await workbench.addTab(card.cardId, CARDS.counter);
    const thirdTabId = await workbench.addTab(card.cardId, CARDS.faulty);
    // 第一个页签拖到第三个页签的右半边：插到最后
    const first = await workbench.centerOf(workbench.tabButton(card.tabId));
    const thirdBox = await workbench.boxOf(workbench.tabButton(thirdTabId));
    const lastSlot = { x: thirdBox.x + thirdBox.width * 0.75, y: first.y };
    await workbench.page.mouse.move(first.x, first.y);
    await workbench.page.mouse.down();
    await workbench.page.mouse.move(lastSlot.x, lastSlot.y, { steps: 8 });
    await expect(workbench.card(card.cardId).locator('[class*="_tabInsertion_"]')).toHaveCount(1);
    await workbench.page.mouse.up();
    await expect
      .poll(() => workbench.tabIdsOf(card.cardId))
      .toEqual([secondTabId, thirdTabId, card.tabId]);
    expect((await workbench.cardState(card.cardId)).activeTabId).toBe(card.tabId);
    await expect(workbench.card(card.cardId).getByRole('tab')).toHaveText(['0', '出错卡', '便签']);

    // 第三个页签（出错卡，现在排第二）拖到第一个页签的左半边：插到最前
    const faulty = await workbench.centerOf(workbench.tabButton(thirdTabId));
    const firstBox = await workbench.boxOf(workbench.tabButton(secondTabId));
    await workbench.drag(faulty, { x: firstBox.x + firstBox.width * 0.25, y: faulty.y });
    await expect
      .poll(() => workbench.tabIdsOf(card.cardId))
      .toEqual([thirdTabId, secondTabId, card.tabId]);
    expect((await workbench.canvas()).cards).toHaveLength(2);
  });
});

test.describe('页签：模型实例和暂停', () => {
  test('页签换了卡（拖进别的卡、调顺序、拖出来、整张卡并进去），模型还是同一个实例：便签的文字、计数器的数字都在', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const home = await workbench.placeCard(CARDS.note, { x: 0, y: 0, w: 548, h: 308 });
    const other = await workbench.placeCard(CARDS.counter, { x: 800, y: 0, w: 388, h: 228 });
    const noteTabId = home.tabId;
    await workbench.fillWithoutScrolling(
      workbench.card(home.cardId).getByRole('textbox', { name: '便签' }),
      '别弄丢我',
    );
    const counterTabId = await workbench.addTab(home.cardId, CARDS.counter);
    const plusOne = workbench.card(home.cardId).getByRole('button', { name: '加一', exact: true });
    await plusOne.click(WITHOUT_SCROLLING);
    await plusOne.click(WITHOUT_SCROLLING);
    await plusOne.click(WITHOUT_SCROLLING);
    const noteState = { draft: '别弄丢我', saved: '' };
    const counterState = { count: 3 };
    expect(await workbench.tabState(noteTabId)).toEqual(noteState);
    expect(await workbench.tabState(counterTabId)).toEqual(counterState);

    // 拖进别的卡
    await workbench.mergeTabInto(counterTabId, other.cardId);
    await expect.poll(() => workbench.cardIdOfTab(counterTabId)).toBe(other.cardId);
    expect(await workbench.tab(counterTabId)).toEqual({
      status: 'ready',
      state: counterState,
      isActive: true,
    });
    await expect(workbench.card(other.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '3',
    );

    // 在别的卡里调顺序
    const counterTab = await workbench.centerOf(workbench.tabButton(counterTabId));
    const firstBox = await workbench.boxOf(workbench.tabButton(other.tabId));
    await workbench.drag(counterTab, { x: firstBox.x + firstBox.width * 0.25, y: counterTab.y });
    await expect.poll(() => workbench.tabIdsOf(other.cardId)).toEqual([counterTabId, other.tabId]);
    expect(await workbench.tabState(counterTabId)).toEqual(counterState);

    // 拖出来变成新卡
    await workbench.drag(
      await workbench.centerOf(workbench.tabButton(counterTabId)),
      await workbench.screenPointOf({ x: 120, y: 400 }),
    );
    await expect.poll(() => workbench.cardIdOfTab(counterTabId)).not.toBe(other.cardId);
    const detachedCardId = await workbench.cardIdOfTab(counterTabId);
    if (detachedCardId === undefined) {
      throw new Error('计数器页签不见了');
    }
    expect(await workbench.tabState(counterTabId)).toEqual(counterState);
    await expect(workbench.card(detachedCardId).getByRole('status', { name: '计数器' })).toHaveText(
      '3',
    );
    expect(await workbench.tabState(noteTabId)).toEqual(noteState);
    await expect(workbench.card(home.cardId).getByRole('textbox', { name: '便签' })).toHaveValue(
      '别弄丢我',
    );

    // 整张卡并进便签所在的卡
    await workbench.mergeCardInto(detachedCardId, home.cardId);
    await expect.poll(() => workbench.cardIdOfTab(counterTabId)).toBe(home.cardId);
    await expect(workbench.card(detachedCardId)).toHaveCount(0);
    expect(await workbench.tab(counterTabId)).toEqual({
      status: 'ready',
      state: counterState,
      isActive: true,
    });
    expect(await workbench.tabState(noteTabId)).toEqual(noteState);
    await workbench.tabButton(noteTabId).click(WITHOUT_SCROLLING);
    await expect(workbench.card(home.cardId).getByRole('textbox', { name: '便签' })).toHaveValue(
      '别弄丢我',
    );
    expect(await workbench.errors()).toEqual([]);
  });

  test('视口外的卡、卡里不是当前的那些页签：模型暂停；回到视口内、切成当前页签时恢复', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const near = await workbench.placeCard(CARDS.counter, { x: 0, y: 0, w: 388, h: 228 });
    const far = await workbench.placeFarCard(CARDS.counter, { x: 2400, y: 0, w: 228, h: 228 });
    const secondTabId = await workbench.addTab(near.cardId, CARDS.counter);
    await expect.poll(() => workbench.isTabActive(secondTabId)).toBe(true);
    expect(await workbench.isTabActive(near.tabId)).toBe(false);
    expect(await workbench.isTabActive(far.tabId)).toBe(false);
    // 视口外的卡藏着、不画（需求 0193：视图先留着，30 秒后才卸），模型照样暂停
    await expect(workbench.card(far.cardId)).toHaveAttribute('data-parked', 'true');

    await workbench.setCamera({ x: 2000, y: 0, zoom: 1 });
    await expect.poll(() => workbench.isTabActive(far.tabId)).toBe(true);
    await expect.poll(() => workbench.isTabActive(secondTabId)).toBe(false);
    await expect(workbench.card(far.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '0',
    );

    await workbench.setCamera({ x: 0, y: 0, zoom: 1 });
    await expect.poll(() => workbench.isTabActive(secondTabId)).toBe(true);
    await expect.poll(() => workbench.isTabActive(far.tabId)).toBe(false);
    await workbench.tabButton(near.tabId).click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.isTabActive(near.tabId)).toBe(true);
    expect(await workbench.isTabActive(secondTabId)).toBe(false);
  });
});
