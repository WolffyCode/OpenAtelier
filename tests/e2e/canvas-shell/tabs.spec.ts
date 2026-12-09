import { expect, test } from '@playwright/test';
import { CARDS, CARD_GRID_NAMES, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 页面上记「最近一次右键有没有被拦下」用的键
const CONTEXT_MENU_PREVENTED = 'openatelierE2eContextMenuPrevented';

test.describe('页签：新增和切换', () => {
  test('标题栏的「+」不弹菜单，直接加一个空白页签并切过去；点宫格的一格，它原地变成那种卡片', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 10, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 12, row: 0, w: 8, h: 6 });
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
    const counter = await workbench.placeCard(CARDS.counter, { col: 0, row: 0, w: 10, h: 8 });
    await workbench.placeCard(CARDS.note, { col: 12, row: 0, w: 8, h: 6 });
    const grab = await workbench.grabPoint(counter.cardId);
    await workbench.mouse.click(grab.x, grab.y, { button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText([
      /^新增页签/u,
      /^重命名页签…/u,
      '联动设置…',
      '固定',
      '悬浮',
      /^放大/u,
      '清零',
      /^关闭页签/u,
      '关闭这张卡',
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
    const links = await workbench.placeCard(CARDS.links, { col: 0, row: 0, w: 12, h: 8 });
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
    const counter = await workbench.placeCard(CARDS.counter, { col: 0, row: 0, w: 10, h: 8 });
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

  test('空白页签跟别的页签一样：拖出来变成一张卡，拖进别的卡合并，关掉不用确认', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 10, h: 8 });
    const target = await workbench.placeCard(CARDS.counter, { col: 24, row: 0, w: 8, h: 6 });
    await workbench.cardButton(source.cardId, '新增页签').click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.componentsOf(source.cardId)).toEqual([CARDS.note, 'blank']);
    const blankTabId = (await workbench.cardState(source.cardId)).activeTabId;

    // 拖出来：想要的是空白卡的 8 × 8
    await workbench.drag(
      await workbench.centerOf(workbench.tabButton(blankTabId)),
      await workbench.cellCenter({ col: 12, row: 2 }),
    );
    await expect.poll(() => workbench.cardIdOfTab(blankTabId)).not.toBe(source.cardId);
    const detachedCardId = await workbench.cardIdOfTab(blankTabId);
    if (detachedCardId === undefined) {
      throw new Error('空白页签不见了');
    }
    expect(await workbench.rectOf(detachedCardId)).toEqual({ col: 12, row: 2, w: 8, h: 8 });
    expect(await workbench.componentsOf(detachedCardId)).toEqual(['blank']);
    await expect(workbench.cardTypeGrid(detachedCardId)).toBeVisible();

    // 拖进别的卡：停一下并进去成为当前页签，原来那张卡没页签了就消失
    await workbench.mergeCardInto(detachedCardId, target.cardId);
    await expect.poll(() => workbench.cardIdOfTab(blankTabId)).toBe(target.cardId);
    await expect(workbench.card(detachedCardId)).toHaveCount(0);
    expect(await workbench.componentsOf(target.cardId)).toEqual([CARDS.counter, 'blank']);
    expect((await workbench.cardState(target.cardId)).activeTabId).toBe(blankTabId);

    // 关掉：没有确认框
    await workbench
      .card(target.cardId)
      .getByRole('button', { name: '关闭页签「新页签」' })
      .click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.tabIdsOf(target.cardId)).toEqual([target.tabId]);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });

  test('点页签切换；页签上显示组件给的标题、图标', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 12, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 14, row: 0, w: 8, h: 6 });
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
    await expect(counterTab.locator('svg.lucide-calculator')).toHaveCount(1);
    await expect(noteTab).toHaveText('便签');
    await expect(noteTab.locator('svg.lucide-sticky-note')).toHaveCount(1);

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
    const card = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 12, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 14, row: 0, w: 8, h: 6 });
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
    const card = await workbench.placeCard(CARDS.counter, { col: 0, row: 0, w: 12, h: 8 });
    const other = await workbench.placeCard(CARDS.counter, { col: 14, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 24, row: 0, w: 8, h: 6 });
    const secondTabId = await workbench.addTab(card.cardId, CARDS.counter);
    await workbench
      .card(card.cardId)
      .getByRole('button', { name: '关闭页签「0」' })
      .first()
      .click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect.poll(() => workbench.tabIdsOf(card.cardId)).toEqual([secondTabId]);
    // 卡里只剩一个页签时标题栏没有页签的关闭按钮，最后一个页签用画布命令关
    await workbench.dispatchCanvas('closeTab', { tabId: secondTabId, viewCol: 0 });
    await expect(workbench.card(card.cardId)).toHaveCount(0);
    expect((await workbench.canvas()).cards.map((each) => each.id)).not.toContain(card.cardId);
    expect(await workbench.tab(secondTabId)).toBeUndefined();
    expect(await workbench.rectOf(other.cardId)).toEqual({ col: 14, row: 0, w: 8, h: 6 });
  });
});

test.describe('页签：拖动', () => {
  test('把页签拖出标题栏放在画布空白处：新卡的左上角落在指针那一格，按卡片类型想要的大小', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 12, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    const counterTabId = await workbench.addTab(source.cardId, CARDS.counter);
    await workbench.dispatchTab(counterTabId, 'increment', {});
    const from = await workbench.centerOf(workbench.tabButton(counterTabId));
    const to = await workbench.cellCenter({ col: 12, row: 10 });
    await workbench.mouse.move(from.x, from.y);
    await workbench.mouse.down();
    await workbench.mouse.move(to.x, to.y, { steps: 8 });
    await expect(workbench.tabButton(counterTabId)).toHaveAttribute('data-lifted', 'true');
    // 计数器想要 8 × 8，落点第 10 行往下只剩 6 行：整张往上挪到第 8 行
    await workbench.expectBox(workbench.dropPreview, () =>
      workbench.screenBoxOf({ col: 12, row: 8, w: 8, h: 8 }),
    );
    await workbench.mouse.up();
    await expect.poll(() => workbench.cardIdOfTab(counterTabId)).not.toBe(source.cardId);
    const newCardId = await workbench.cardIdOfTab(counterTabId);
    if (newCardId === undefined) {
      throw new Error('页签不见了');
    }
    const newCard = await workbench.cardState(newCardId);
    expect(await workbench.rectOf(newCardId)).toEqual({ col: 12, row: 8, w: 8, h: 8 });
    expect(newCard.tabs.map((tab) => tab.id)).toEqual([counterTabId]);
    expect(newCard.activeTabId).toBe(counterTabId);
    expect(await workbench.tabIdsOf(source.cardId)).toEqual([source.tabId]);
    expect(await workbench.tabState(counterTabId)).toEqual({ count: 1 });
    await workbench.expectCardAt(newCardId, { col: 12, row: 8, w: 8, h: 8 });
    await expect(workbench.card(newCardId).getByRole('status', { name: '计数器' })).toHaveText('1');
    await workbench.expectNoOverlap();
  });

  test('把页签拖到一张卡左边那道缝：变成一张新卡插在它前面，它往右让', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const left = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 10, h: 16 });
    const source = await workbench.placeCard(CARDS.counter, { col: 12, row: 0, w: 10, h: 16 });
    const counterTabId = await workbench.addTab(source.cardId, CARDS.counter);
    const from = await workbench.centerOf(workbench.tabButton(counterTabId));
    const seam = await workbench.seamPoint(left.cardId, 'left');
    await workbench.liftAndMoveTo(from, seam);
    await expect(workbench.activeSeam).toHaveAttribute('data-active-seam', `${left.cardId}:left`);
    await workbench.expectCardAt(left.cardId, { col: 8, row: 0, w: 10, h: 16 });
    await workbench.mouse.up();
    await expect.poll(() => workbench.cardIdOfTab(counterTabId)).not.toBe(source.cardId);
    const newCardId = await workbench.cardIdOfTab(counterTabId);
    if (newCardId === undefined) {
      throw new Error('页签不见了');
    }
    expect(await workbench.rectOf(newCardId)).toEqual({ col: 0, row: 0, w: 8, h: 8 });
    expect(await workbench.rectOf(left.cardId)).toEqual({ col: 8, row: 0, w: 10, h: 16 });
    await workbench.expectNoOverlap();
  });

  test('把页签拖到别的卡的标题栏：它挪进那张卡，成为那张卡的当前页签', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 12, h: 8 });
    const target = await workbench.placeCard(CARDS.counter, { col: 14, row: 0, w: 10, h: 6 });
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
    const source = await workbench.placeCard(CARDS.counter, { col: 0, row: 0, w: 8, h: 6 });
    const target = await workbench.placeCard(CARDS.counter, { col: 10, row: 0, w: 8, h: 6 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    await workbench.dispatchCanvas('moveTab', {
      tabId: source.tabId,
      to: { kind: 'card', cardId: target.cardId },
      viewCol: 0,
    });
    await expect(workbench.card(source.cardId)).toHaveCount(0);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([target.tabId, source.tabId]);
    expect((await workbench.cardState(target.cardId)).activeTabId).toBe(source.tabId);
  });

  test('在自己的标题栏里拖动页签调整顺序', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 18, h: 8 });
    await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 8, h: 6 });
    const secondTabId = await workbench.addTab(card.cardId, CARDS.counter);
    const thirdTabId = await workbench.addTab(card.cardId, CARDS.faulty);
    // 第一个页签拖到第三个页签的右半边：插到最后
    const first = await workbench.centerOf(workbench.tabButton(card.tabId));
    const thirdBox = await workbench.boxOf(workbench.tabButton(thirdTabId));
    const lastSlot = { x: thirdBox.x + thirdBox.width * 0.75, y: first.y };
    await workbench.mouse.move(first.x, first.y);
    await workbench.mouse.down();
    await workbench.mouse.move(lastSlot.x, lastSlot.y, { steps: 8 });
    await expect(workbench.card(card.cardId).locator('[class*="_tabInsertion_"]')).toHaveCount(1);
    await workbench.mouse.up();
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
  test('页签换了卡（拖出来、合并、调顺序），模型还是同一个实例：便签的文字、计数器的数字都在', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const home = await workbench.placeCard(CARDS.note, { col: 0, row: 0, w: 14, h: 8 });
    const other = await workbench.placeCard(CARDS.counter, { col: 20, row: 0, w: 10, h: 6 });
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

    // 拖出来变成新卡
    await workbench.drag(
      await workbench.centerOf(workbench.tabButton(noteTabId)),
      await workbench.cellCenter({ col: 2, row: 10 }),
    );
    await expect.poll(() => workbench.cardIdOfTab(noteTabId)).not.toBe(home.cardId);
    const detachedCardId = await workbench.cardIdOfTab(noteTabId);
    if (detachedCardId === undefined) {
      throw new Error('便签页签不见了');
    }
    expect(await workbench.tab(noteTabId)).toEqual({
      status: 'ready',
      state: noteState,
      isActive: true,
    });
    await expect(workbench.card(detachedCardId).getByRole('textbox', { name: '便签' })).toHaveValue(
      '别弄丢我',
    );

    // 计数器（现在是原卡唯一的页签）整张卡并进别的卡
    await workbench.mergeCardInto(home.cardId, other.cardId);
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

    // 拖进便签所在的卡
    await workbench.mergeTabInto(counterTabId, detachedCardId);
    await expect.poll(() => workbench.cardIdOfTab(counterTabId)).toBe(detachedCardId);
    expect(await workbench.tabState(counterTabId)).toEqual(counterState);
    expect(await workbench.tabState(noteTabId)).toEqual(noteState);
    await workbench.tabButton(noteTabId).click(WITHOUT_SCROLLING);
    await expect(workbench.card(detachedCardId).getByRole('textbox', { name: '便签' })).toHaveValue(
      '别弄丢我',
    );
    expect(await workbench.errors()).toEqual([]);
  });

  test('视口外的卡、卡里不是当前的那些页签：模型暂停；回到视口内、切成当前页签时恢复', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const near = await workbench.placeCard(CARDS.counter, { col: 0, row: 0, w: 10, h: 6 });
    const far = await workbench.placeFarCard(CARDS.counter, { col: 60, row: 0, w: 6, h: 6 });
    const secondTabId = await workbench.addTab(near.cardId, CARDS.counter);
    await expect.poll(() => workbench.isTabActive(secondTabId)).toBe(true);
    expect(await workbench.isTabActive(near.tabId)).toBe(false);
    expect(await workbench.isTabActive(far.tabId)).toBe(false);
    // 暂停的页签不挂视图
    await expect(workbench.card(far.cardId).getByRole('status', { name: '计数器' })).toHaveCount(0);

    const { colPx } = await workbench.cellSize();
    await workbench.scrollTo(50 * colPx);
    await expect.poll(() => workbench.isTabActive(far.tabId)).toBe(true);
    await expect.poll(() => workbench.isTabActive(secondTabId)).toBe(false);
    await expect(workbench.card(far.cardId).getByRole('status', { name: '计数器' })).toHaveText(
      '0',
    );

    await workbench.scrollTo(0);
    await expect.poll(() => workbench.isTabActive(secondTabId)).toBe(true);
    await expect.poll(() => workbench.isTabActive(far.tabId)).toBe(false);
    await workbench.tabButton(near.tabId).click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.isTabActive(near.tabId)).toBe(true);
    expect(await workbench.isTabActive(secondTabId)).toBe(false);
  });
});
