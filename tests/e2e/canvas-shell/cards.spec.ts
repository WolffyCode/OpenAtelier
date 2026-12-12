import { expect, test } from '@openatelier/testkit/e2e';
import {
  CARD_GAP,
  CARD_GRID_NAMES,
  CARDS,
  WITHOUT_SCROLLING,
  WorkbenchPage,
  expectRectNear,
  type Box,
  type Camera,
  type Point,
  type WorldRect,
} from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 放大的卡让开浮岛那一条：浮岛默认贴在下边，让下面 56（需求 0195）
const ISLAND_BAND = 56;

/** 放大的卡铺满的那一块：画布区去掉下边浮岛那一条。 */
function aboveIsland(area: Box): Box {
  return { ...area, height: area.height - ISLAND_BAND };
}

// 卡片夹具的便签、计数器、空白卡默认都是 8 × 8 格；网页 9 × 8；最小 4 × 3
const DEFAULT_CELLS = { w: 8, h: 8 };
const WEB_PAGE_CELLS = { w: 9, h: 8 };
const MIN_CELLS = { w: 4, h: 3 };
const SETTLE_FRAMES = 30;
// 卡摆在小数像素上，逐帧量到的左边缘跟算出来的差不到一个多像素
const FRAME_TOLERANCE_PX = 1.5;

test.describe('卡片：新增', () => {
  test('右键画布空白处：「新增卡片」，下面是整理那三种（需求 0194）；点新增卡片出一张空白卡，宫格里列出已登记的卡片类型，点一格它就变成那种卡片', async ({
    page,
    testHost,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const point = await workbench.screenPointOf({ x: 200, y: 150 });
    await workbench.page.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: '新增卡片' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText([
      '新增卡片',
      '解开叠住的卡',
      '排成一行',
      '排成网格',
    ]);
    await menu.getByRole('menuitem', { name: '新增卡片' }).click(WITHOUT_SCROLLING);
    await expect(menu).toBeHidden();
    const { cards } = await workbench.canvas();
    expect(cards).toHaveLength(1);
    const [blank] = cards;
    if (blank === undefined) {
      throw new Error('没有新建出卡片');
    }
    expect(blank.tabs).toEqual([{ id: blank.activeTabId, kind: 'blank' }]);
    const size = await workbench.pixelSizeOf(DEFAULT_CELLS);
    expectRectNear(await workbench.rectOf(blank.id), { x: 200, y: 150, ...size });
    await expect(workbench.header(blank.id)).toContainText('新页签');
    await expect(workbench.cardTypeGrid(blank.id).getByRole('button')).toHaveText(CARD_GRID_NAMES);
    await workbench.chooseCardType(blank.id, '计数器');
    expect((await workbench.cardState(blank.id)).tabs).toEqual([
      {
        id: blank.activeTabId,
        kind: 'content',
        component: CARDS.counter,
        params: {},
        // 连着本机 host：组件记在声明它的那台 host 上
        hostId: testHost.hostId,
      },
    ]);
    await expect(page.getByRole('status', { name: '计数器' })).toHaveText('0');
  });

  test('右键点的地方被别的卡占着：新卡放到附近最近的空位，跟谁都隔一个缝，别的卡一张都不动', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const occupied = { x: 100, y: 100, w: 400, h: 300 };
    const existing = await workbench.placeCard(CARDS.counter, occupied);
    // 点在那张卡底下 10 像素：这里是空白，可新卡放这儿就跟它挨得不到一个缝
    const cardId = await workbench.createCardByRightClick({ x: 100, y: 410 }, '便签');
    expect(await workbench.rectOf(existing.cardId)).toEqual(occupied);
    const rect = await workbench.rectOf(cardId);
    expect(rect.x).toBeCloseTo(occupied.x, 0);
    expect(rect.y).toBeCloseTo(occupied.y + occupied.h + CARD_GAP, 0);
    await workbench.expectNoOverlap();
  });

  test('宫格里选了类型：刚新增的空白卡左上角不动、长到这种卡想要的大小；调过大小的空白卡不变（需求 0153）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const web = await workbench.createCardByRightClick({ x: 60, y: 40 }, '网页');
    const webSize = await workbench.pixelSizeOf(WEB_PAGE_CELLS);
    expectRectNear(await workbench.rectOf(web), { x: 60, y: 40, ...webSize });
    await workbench.expectCardAt(web, await workbench.rectOf(web));

    const resized = { x: 520, y: 40, w: 500, h: 260 };
    const blank = await workbench.createBlankCardByRightClick({ x: 520, y: 40 });
    await workbench.dispatchCanvas('moveCard', { cardId: blank, rect: resized });
    await workbench.chooseCardType(blank, '链接');
    await workbench.expectCardAt(blank, resized);
  });

  test('⌘D、⇧⌘D：在选中的卡右边、下面隔一个缝放一张空白卡；挡路的卡跳过去接着找，谁都不挤', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = { x: 40, y: 40, w: 300, h: 200 };
    const note = await workbench.placeCard(CARDS.note, source);
    const blocker = { x: 360, y: 40, w: 200, h: 150 };
    await workbench.placeCard(CARDS.counter, blocker);
    const size = await workbench.pixelSizeOf(DEFAULT_CELLS);
    const newCardIds = async (known: readonly string[]): Promise<string[]> =>
      (await workbench.canvas()).cards.map((card) => card.id).filter((id) => !known.includes(id));

    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    const before = (await workbench.canvas()).cards.map((card) => card.id);
    await page.keyboard.press('Meta+D');
    await expect.poll(async () => (await newCardIds(before)).length).toBe(1);
    const [right = ''] = await newCardIds(before);
    expect(await workbench.rectOf(right)).toEqual({
      x: blocker.x + blocker.w + CARD_GAP,
      y: source.y,
      ...size,
    });

    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    const withRight = [...before, right];
    await page.keyboard.press('Meta+Shift+D');
    await expect.poll(async () => (await newCardIds(withRight)).length).toBe(1);
    const [below = ''] = await newCardIds(withRight);
    expect(await workbench.rectOf(below)).toEqual({
      x: source.x,
      y: source.y + source.h + CARD_GAP,
      ...size,
    });
    expect(await workbench.rectOf(note.cardId)).toEqual(source);
    await workbench.expectNoOverlap();
  });

  test('没给落点的新建：在眼前这一屏里找空位，离视口边一个缝；接着建的排在旁边，不重叠', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const size = await workbench.pixelSizeOf(DEFAULT_CELLS);
    const first = await workbench.createCard(CARDS.note);
    expect(await workbench.rectOf(first.cardId)).toEqual({ x: CARD_GAP, y: CARD_GAP, ...size });
    await workbench.expectCardAt(first.cardId, await workbench.rectOf(first.cardId));
    const second = await workbench.createCard(CARDS.counter);
    expect(await workbench.rectOf(second.cardId)).toEqual({
      x: CARD_GAP + size.w + CARD_GAP,
      y: CARD_GAP,
      ...size,
    });
    await workbench.expectNoOverlap();
  });

  test('右键点在卡片上不弹「新增卡片」', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 400, h: 300 });
    await workbench
      .card(note.cardId)
      .getByRole('textbox')
      .click({ ...WITHOUT_SCROLLING, button: 'right' });
    await expect(page.getByRole('menu', { name: '新增卡片' })).toHaveCount(0);
  });
});

test.describe('卡片：移动和叠放', () => {
  test('拖标题栏：挪不到 4 像素不算拖；拖动中卡贴着指针走、按住的那一点一直在指针下面，松手才写进模型', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const card = await workbench.placeCard(CARDS.counter, rect);
    const grab = await workbench.grabPoint(card.cardId);
    await workbench.page.mouse.move(grab.x, grab.y);
    await workbench.page.mouse.down();
    await workbench.page.mouse.move(grab.x + 2, grab.y + 1);
    await expect(workbench.card(card.cardId)).toHaveAttribute('data-lifted', 'false');
    await workbench.page.mouse.up();
    expect(await workbench.rectOf(card.cardId)).toEqual(rect);

    const start = await workbench.boxOf(workbench.card(card.cardId));
    const offset = { x: grab.x - start.x, y: grab.y - start.y };
    await workbench.page.mouse.move(grab.x, grab.y);
    await workbench.page.mouse.down();
    for (const step of [
      { x: 30, y: 10 },
      { x: 120, y: 60 },
      { x: 260, y: 140 },
    ]) {
      await workbench.page.mouse.move(grab.x + step.x, grab.y + step.y);
      await expect(workbench.card(card.cardId)).toHaveAttribute('data-lifted', 'true');
      const box = await workbench.boxOf(workbench.card(card.cardId));
      expect(box.x + offset.x).toBeCloseTo(grab.x + step.x, 0);
      expect(box.y + offset.y).toBeCloseTo(grab.y + step.y, 0);
      expect(await workbench.rectOf(card.cardId)).toEqual(rect);
    }
    await workbench.page.mouse.up();
    await expect.poll(async () => (await workbench.rectOf(card.cardId)).x).not.toBe(rect.x);
    expectRectNear(await workbench.rectOf(card.cardId), { ...rect, x: 300, y: 180 });
  });

  test('松手后卡直接停在落点，不先闪回拿起时的位置', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 300, h: 200 };
    const card = await workbench.placeCard(CARDS.counter, rect);
    const grab = await workbench.grabPoint(card.cardId);
    await workbench.liftAndMoveTo(grab, { x: grab.x + 300, y: grab.y + 120 });
    const landed = await workbench.boxOf(workbench.card(card.cardId));
    await workbench.recordCardFrames(card.cardId);
    await workbench.page.mouse.up();
    // 记 30 帧（60 Hz 下半秒），松手后的每一帧都看到
    const lefts = await workbench.recordedCardFrames(SETTLE_FRAMES);
    const farthest = Math.max(...lefts.map((left) => Math.abs(left - landed.x)));
    expect(farthest, `松手后各帧的左边缘：${lefts.map(Math.round).join(', ')}`).toBeLessThan(
      FRAME_TOLERANCE_PX,
    );
    await expect.poll(async () => (await workbench.rectOf(card.cardId)).x).not.toBe(rect.x);
  });

  test('拖到别的卡上松手就叠在上面，被压住的卡一动不动；浮岛写着几张叠着', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const below = { x: 400, y: 40, w: 400, h: 300 };
    const under = await workbench.placeCard(CARDS.note, below);
    const dragged = await workbench.placeCard(CARDS.counter, { x: 20, y: 400, w: 300, h: 200 });
    await workbench.dragCardBy(dragged.cardId, { x: 450, y: -300 });
    await expect.poll(async () => (await workbench.rectOf(dragged.cardId)).y).toBeLessThan(400);
    expect(await workbench.rectOf(under.cardId)).toEqual(below);
    expect((await workbench.cardState(under.cardId)).tabs).toHaveLength(1);
    await expect(page.getByRole('toolbar', { name: '浮岛' }).getByTitle('2 张叠着')).toBeVisible();
    // 拖过去的卡在上面：两张重叠的地方露出来的是它
    const overlap = await workbench.screenPointOf({ x: 500, y: 200 });
    expect(await workbench.cardIdAtPoint(overlap)).toBe(dragged.cardId);
  });

  test('点一下被压住的卡，它排到最上面', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const lower = await workbench.placeCard(CARDS.note, { x: 40, y: 40, w: 400, h: 300 });
    const upper = await workbench.placeCard(CARDS.counter, { x: 200, y: 120, w: 400, h: 300 });
    const overlap = await workbench.screenPointOf({ x: 300, y: 250 });
    expect(await workbench.cardIdAtPoint(overlap)).toBe(upper.cardId);
    const exposed = await workbench.screenPointOf({ x: 100, y: 200 });
    await workbench.page.mouse.click(exposed.x, exposed.y);
    await expect.poll(() => workbench.cardIdAtPoint(overlap)).toBe(lower.cardId);
    await expect(workbench.card(lower.cardId)).toHaveAttribute('data-focused', 'true');
    const { cards } = await workbench.canvas();
    const zOf = (cardId: string): number => cards.find((card) => card.id === cardId)?.z ?? 0;
    expect(zOf(lower.cardId)).toBeGreaterThan(zOf(upper.cardId));
  });

  test('拖动中按 Esc 取消：卡滑回原处，模型不变', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const card = await workbench.placeCard(CARDS.counter, rect);
    const grab = await workbench.grabPoint(card.cardId);
    await workbench.liftAndMoveTo(grab, { x: grab.x + 300, y: grab.y + 100 });
    await page.keyboard.press('Escape');
    await workbench.page.mouse.up();
    await workbench.expectCardAt(card.cardId, rect);
    expect(await workbench.rectOf(card.cardId)).toEqual(rect);
  });

  test('拖到画布区外面松手不算落下：卡滑回原处', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const card = await workbench.placeCard(CARDS.counter, rect);
    const grab = await workbench.grabPoint(card.cardId);
    const area = await workbench.areaBox();
    await workbench.liftAndMoveTo(grab, { x: area.x - 10, y: grab.y });
    await workbench.page.mouse.up();
    await workbench.expectCardAt(card.cardId, rect);
    expect(await workbench.rectOf(card.cardId)).toEqual(rect);
  });
});

test.describe('卡片：合并只认标题栏（需求 0188）', () => {
  test('拖到别的卡的标题栏上停一下：拖着的卡缩成小条「松手并成页签」，目标标题栏染绿；松手页签插到指着的地方，拖着的卡没了', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.counter, { x: 40, y: 360, w: 300, h: 200 });
    const targetRect = { x: 400, y: 40, w: 400, h: 260 };
    const target = await workbench.placeCard(CARDS.note, targetRect);
    const secondTabId = await workbench.addTab(target.cardId, CARDS.counter);
    // 指着目标卡第一个页签的左半边：插到它前面
    const firstTab = await workbench.boxOf(workbench.tabButton(target.tabId));
    const to = { x: firstTab.x + 4, y: firstTab.y + firstTab.height / 2 };
    await workbench.liftAndMoveTo(await workbench.grabPoint(source.cardId), to);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-merge-target', 'true');
    await expect(page.locator('[data-drag-ghost]')).toContainText('松手并成页签');
    await expect(workbench.card(source.cardId)).toHaveCSS('opacity', '0');
    await workbench.page.mouse.up();
    await expect(workbench.card(source.cardId)).toHaveCount(0);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([
      source.tabId,
      target.tabId,
      secondTabId,
    ]);
    expect((await workbench.cardState(target.cardId)).activeTabId).toBe(source.tabId);
    expect(await workbench.rectOf(target.cardId)).toEqual(targetRect);
  });

  test('只有一个页签的卡拖它的页签就是拖整张卡：停在别的卡标题栏上照样并进去', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const source = await workbench.placeCard(CARDS.counter, { x: 40, y: 360, w: 300, h: 200 });
    const target = await workbench.placeCard(CARDS.note, { x: 400, y: 40, w: 400, h: 260 });
    await workbench.mergeCardInto(source.cardId, target.cardId);
    await expect(workbench.card(source.cardId)).toHaveCount(0);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([target.tabId, source.tabId]);
  });

  test('落在别的卡的卡身上停多久都是叠放；Esc 取消时卡滑回原处', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 360, w: 300, h: 200 };
    const source = await workbench.placeCard(CARDS.counter, rect);
    const target = await workbench.placeCard(CARDS.note, { x: 400, y: 40, w: 400, h: 260 });
    const body = await workbench.screenPointOf({ x: 600, y: 200 });
    await workbench.liftAndMoveTo(await workbench.grabPoint(source.cardId), body);
    await page.waitForTimeout(300);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-merge-target', 'false');
    await page.keyboard.press('Escape');
    await workbench.page.mouse.up();
    await workbench.expectCardAt(source.cardId, rect);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([target.tabId]);
  });
});

test.describe('卡片：⌘ 拖平移、⌘ 点交还卡片（需求 0217）', () => {
  test('按住 ⌘ 拖便签的内容：平移画布，卡不挪；便签里不选字、不拿焦点', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const note = await workbench.placeCard(CARDS.note, rect);
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    const from = await workbench.centerOf(textbox);
    await page.keyboard.down('Meta');
    await workbench.drag(from, { x: from.x + 200, y: from.y + 100 });
    await page.keyboard.up('Meta');
    await expect.poll(() => workbench.camera()).toEqual({ x: -200, y: -100, zoom: 1 });
    expect(await workbench.rectOf(note.cardId)).toEqual(rect);
    await expect(textbox).not.toBeFocused();
  });

  test('⌘ 点计数器的「加一」不拖：按钮照常收到点击；卡、画布都不动', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const counter = await workbench.placeCard(CARDS.counter, rect);
    const card = workbench.card(counter.cardId);
    await page.keyboard.down('Meta');
    await card.getByRole('button', { name: '加一' }).click(WITHOUT_SCROLLING);
    await page.keyboard.up('Meta');
    await expect(card.getByRole('status')).toHaveText('1');
    expect(await workbench.rectOf(counter.cardId)).toEqual(rect);
    expect(await workbench.camera()).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  test('⌃ 交还系统：⌃ 点空白处就是右键，出「新增卡片」；⌃ 拖便签不挪卡', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const note = await workbench.placeCard(CARDS.note, rect);
    const blank = await workbench.screenPointOf({ x: 700, y: 400 });
    await page.keyboard.down('Control');
    await workbench.page.mouse.click(blank.x, blank.y);
    await page.keyboard.up('Control');
    await expect(page.getByRole('menu', { name: '新增卡片' })).toBeVisible();
    await page.keyboard.press('Escape');
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    const from = await workbench.centerOf(textbox);
    await page.keyboard.down('Control');
    await workbench.drag(from, { x: from.x + 200, y: from.y + 100 });
    await page.keyboard.up('Control');
    expect(await workbench.rectOf(note.cardId)).toEqual(rect);
  });

  test('按住 ⌘ 拖空白处：平移画布，不改选中', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 40, y: 40, w: 400, h: 300 });
    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await expect(workbench.card(note.cardId)).toHaveAttribute('data-focused', 'true');
    const blank = await workbench.screenPointOf({ x: 700, y: 400 });
    await page.keyboard.down('Meta');
    await workbench.drag(blank, { x: blank.x - 150, y: blank.y - 50 });
    await page.keyboard.up('Meta');
    await expect.poll(() => workbench.camera()).toEqual({ x: 150, y: 50, zoom: 1 });
    await expect(workbench.card(note.cardId)).toHaveAttribute('data-focused', 'true');
  });
});

interface EdgePath {
  readonly edge: Point;
  readonly back: Point;
  readonly hasPanned: (camera: Camera) => boolean;
}

/**
 * 在 rect 放一张卡，拖着它到画布区边上，等画布自动平移一段，再离开边松手：
 * 离开边以后镜头不再动；松手后卡落在指针下面、按住的那一点不变、大小不变。
 */
async function expectDragToEdgeLandsUnderPointer(
  workbench: WorkbenchPage,
  rect: WorldRect,
  pathIn: (area: Box) => EdgePath,
): Promise<void> {
  await workbench.open();
  const card = await workbench.placeCard(CARDS.counter, rect);
  const path = pathIn(await workbench.areaBox());
  const grab = await workbench.grabPoint(card.cardId);
  const start = await workbench.screenBoxOf(await workbench.rectOf(card.cardId));
  const grabOffset = { x: grab.x - start.x, y: grab.y - start.y };
  await workbench.liftAndMoveTo(grab, path.edge);
  await expect.poll(async () => path.hasPanned(await workbench.camera())).toBe(true);
  await workbench.page.mouse.move(path.back.x, path.back.y);
  const stopped = await workbench.camera();
  await workbench.page.waitForTimeout(300);
  expect(await workbench.camera()).toEqual(stopped);
  const area = await workbench.areaBox();
  const pointer = {
    x: stopped.x + (path.back.x - area.x) / stopped.zoom,
    y: stopped.y + (path.back.y - area.y) / stopped.zoom,
  };
  await workbench.page.mouse.up();
  await expect.poll(async () => (await workbench.rectOf(card.cardId)).x).not.toBe(rect.x);
  expectRectNear(await workbench.rectOf(card.cardId), {
    ...rect,
    x: pointer.x - grabOffset.x,
    y: pointer.y - grabOffset.y,
  });
}

test.describe('卡片：拖到边上自动平移（需求 0188）', () => {
  test('拖着卡停在画布区右边最边上：停一会儿画布往右走；离开边就停；松手卡落在指针下面、按住的那一点不变', async ({
    page,
  }) => {
    await expectDragToEdgeLandsUnderPointer(
      new WorkbenchPage(page),
      { x: 40, y: 40, w: 300, h: 200 },
      (area) => ({
        edge: { x: area.x + area.width - 4, y: area.y + 300 },
        back: { x: area.x + area.width - 300, y: area.y + 300 },
        hasPanned: (camera) => camera.x > 100,
      }),
    );
  });

  test('往左上角拖：画布往左、往上走，松手卡落在指针下面', async ({ page }) => {
    await expectDragToEdgeLandsUnderPointer(
      new WorkbenchPage(page),
      { x: 400, y: 300, w: 300, h: 200 },
      (area) => ({
        edge: { x: area.x + 4, y: area.y + 4 },
        back: { x: area.x + 300, y: area.y + 200 },
        hasPanned: (camera) => camera.x < -100 && camera.y < -100,
      }),
    );
  });
});

test.describe('卡片：改大小', () => {
  test('拖右边只动右边，伸进别的卡也不挤它；拖左边右边不动，缩到最小 4 × 3 格就停', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const card = await workbench.placeCard(CARDS.note, rect);
    const neighbor = { x: 460, y: 40, w: 300, h: 300 };
    const other = await workbench.placeCard(CARDS.counter, neighbor);
    const east = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'e'));
    await workbench.drag(east, { x: east.x + 120, y: east.y + 40 });
    await expect.poll(async () => (await workbench.rectOf(card.cardId)).w).not.toBe(rect.w);
    expectRectNear(await workbench.rectOf(card.cardId), { ...rect, w: 520 });
    expect(await workbench.rectOf(other.cardId)).toEqual(neighbor);

    const widened = await workbench.rectOf(card.cardId);
    await workbench.expectCardAt(card.cardId, widened);
    const west = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'w'));
    await workbench.drag(west, { x: west.x + 2000, y: west.y });
    const minimum = await workbench.pixelSizeOf(MIN_CELLS);
    await expect
      .poll(async () => (await workbench.rectOf(card.cardId)).w)
      .toBeCloseTo(minimum.w, 0);
    const shrunk = await workbench.rectOf(card.cardId);
    expect(shrunk.x + shrunk.w).toBeCloseTo(widened.x + widened.w, 0);
  });

  test('拖角：按原来的长宽比整体缩放，拖动中边跟着指针走，松手才写进模型', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 200 };
    const card = await workbench.placeCard(CARDS.note, rect);
    const corner = await workbench.centerOf(workbench.resizeHandle(card.cardId, 'se'));
    await workbench.liftAndMoveTo(corner, { x: corner.x + 200, y: corner.y + 100 });
    expect(await workbench.rectOf(card.cardId)).toEqual(rect);
    const live = await workbench.boxOf(workbench.card(card.cardId));
    expect(live.width).toBeCloseTo(600, 0);
    expect(live.height).toBeCloseTo(300, 0);
    await workbench.page.mouse.up();
    await expect.poll(async () => (await workbench.rectOf(card.cardId)).w).not.toBe(rect.w);
    const resized = await workbench.rectOf(card.cardId);
    expect(resized.w / resized.h).toBeCloseTo(rect.w / rect.h, 2);
    expect(resized.x).toBe(rect.x);
    expect(resized.y).toBe(rect.y);
  });
});

test.describe('卡片：放大', () => {
  test('点放大按钮，卡临时铺满画布区（让开下边浮岛那一条）、别的卡藏起来；再点还原，位置和大小不变', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 40, y: 40, w: 400, h: 300 };
    const target = await workbench.placeCard(CARDS.note, rect);
    const other = await workbench.placeCard(CARDS.counter, { x: 500, y: 40, w: 300, h: 300 });
    await workbench.cardButton(target.cardId, '放大').click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    await expect(workbench.header(target.cardId)).toContainText('临时放大 · Esc 还原');
    await expect(workbench.card(other.cardId)).toHaveAttribute('data-hidden', 'true');
    await workbench.expectBox(
      workbench.card(target.cardId),
      aboveIsland(await workbench.areaBox()),
    );
    expect((await workbench.canvas()).maximizedCardId).toBe(target.cardId);
    expect(await workbench.rectOf(target.cardId)).toEqual(rect);

    await workbench.cardButton(target.cardId, '还原').click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    await expect(workbench.card(other.cardId)).toHaveAttribute('data-hidden', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
    await workbench.expectCardAt(target.cardId, rect);
  });

  test('放大和还原都是动过去的，不是瞬移', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    // 测的就是动画：不按「减少动态效果」来
    await workbench.open({ motion: 'full' });
    const rect = { x: 200, y: 120, w: 400, h: 300 };
    const target = await workbench.placeCard(CARDS.note, rect);
    const area = await workbench.areaBox();
    const start = await workbench.screenBoxOf(rect);
    await workbench.recordCardFrames(target.cardId);
    await workbench.cardButton(target.cardId, '放大').click(WITHOUT_SCROLLING);
    const opening = await workbench.recordedCardFrames(30);
    // 中间有几帧停在起点和终点之间
    expect(
      opening.filter((left) => left < start.x - 2 && left > area.x + 2).length,
    ).toBeGreaterThan(0);
    await workbench.recordCardFrames(target.cardId);
    await workbench.cardButton(target.cardId, '还原').click(WITHOUT_SCROLLING);
    const closing = await workbench.recordedCardFrames(30);
    expect(
      closing.filter((left) => left < start.x - 2 && left > area.x + 2).length,
    ).toBeGreaterThan(0);
    await workbench.expectCardAt(target.cardId, rect);
  });

  test('平移、缩放过的画布上放大，卡照样正好铺满画布区（让开浮岛那一条）；双击标题栏放大、Esc 还原', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const rect = { x: 300, y: 200, w: 400, h: 300 };
    const target = await workbench.placeCard(CARDS.counter, rect);
    await workbench.setCamera({ x: 137.5, y: 61.25, zoom: 0.6 });
    const grab = await workbench.grabPoint(target.cardId);
    await workbench.page.mouse.dblclick(grab.x, grab.y);
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'true');
    await workbench.expectBox(
      workbench.card(target.cardId),
      aboveIsland(await workbench.areaBox()),
    );
    await page.keyboard.press('Escape');
    await expect(workbench.card(target.cardId)).toHaveAttribute('data-maximized', 'false');
    expect((await workbench.canvas()).maximizedCardId).toBeNull();
    await workbench.expectCardAt(target.cardId, rect);
  });

  test('同一时间一张画布上最多放大一张', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const first = await workbench.placeCard(CARDS.note, { x: 40, y: 40, w: 300, h: 300 });
    const second = await workbench.placeCard(CARDS.counter, { x: 400, y: 40, w: 300, h: 300 });
    await workbench.cardButton(first.cardId, '放大').click(WITHOUT_SCROLLING);
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-maximized', 'true');
    await workbench.dispatchCanvas('maximizeCard', { cardId: second.cardId });
    await expect(workbench.card(second.cardId)).toHaveAttribute('data-maximized', 'true');
    await expect(workbench.card(first.cardId)).toHaveAttribute('data-maximized', 'false');
    await expect(page.locator('[data-card-id][data-maximized="true"]')).toHaveCount(1);
    expect((await workbench.canvas()).maximizedCardId).toBe(second.cardId);
  });
});

test.describe('卡片：关闭', () => {
  test('关闭卡片：卡里所有页签一起关，页签的模型一起销毁，别的卡不动', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(CARDS.counter, { x: 40, y: 40, w: 300, h: 300 });
    const otherRect = { x: 400, y: 40, w: 300, h: 300 };
    const other = await workbench.placeCard(CARDS.counter, otherRect);
    const secondTabId = await workbench.addTab(target.cardId, CARDS.counter);
    await expect.poll(async () => (await workbench.tab(secondTabId))?.status).toBe('ready');
    await workbench.cardButton(target.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await expect(workbench.confirmDialog).toHaveCount(0);
    await expect(workbench.card(target.cardId)).toHaveCount(0);
    expect(await workbench.tab(target.tabId)).toBeUndefined();
    expect(await workbench.tab(secondTabId)).toBeUndefined();
    expect(await workbench.rectOf(other.cardId)).toEqual(otherRect);
  });

  test('关闭卡片：有页签有未保存的改动时先确认，取消就什么都不关，确认才关', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const target = await workbench.placeCard(CARDS.note, { x: 40, y: 40, w: 400, h: 400 });
    await workbench.fillWithoutScrolling(
      workbench.card(target.cardId).getByRole('textbox', { name: '便签' }),
      '还没保存',
    );
    const counterTabId = await workbench.addTab(target.cardId, CARDS.counter);
    await workbench.cardButton(target.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    const dialog = page.getByRole('alertdialog', { name: '关闭有未保存改动的页签？' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('便签');
    await dialog.getByRole('button', { name: '取消' }).click(WITHOUT_SCROLLING);
    await expect(dialog).toHaveCount(0);
    expect(await workbench.tabIdsOf(target.cardId)).toEqual([target.tabId, counterTabId]);
    expect(await workbench.tabState(target.tabId)).toEqual({ draft: '还没保存', saved: '' });

    await workbench.cardButton(target.cardId, '关闭这张卡').click(WITHOUT_SCROLLING);
    await dialog.getByRole('button', { name: '关闭' }).click(WITHOUT_SCROLLING);
    await expect(workbench.card(target.cardId)).toHaveCount(0);
    expect(await workbench.tab(target.tabId)).toBeUndefined();
    expect(await workbench.tab(counterTabId)).toBeUndefined();
  });
});
