import { expect, test } from '@openatelier/testkit/e2e';
import { CARD_GAP, CARDS, WorkbenchPage, expectRectNear } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

const ANCHOR = { x: 100, y: 100, w: 300, h: 200 };
const MOVING = { x: 100, y: 420, w: 260, h: 180 };

test.describe('对齐参考线（需求 0192）', () => {
  test('拖着卡，左边离别的卡左边差 5 像素：吸上、出一条粉色竖线；松手落在对齐的位置，线没了', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, ANCHOR);
    const moving = await workbench.placeCard(CARDS.counter, MOVING);
    const grab = await workbench.grabPoint(moving.cardId);
    await workbench.liftAndMoveTo(grab, { x: grab.x + 5, y: grab.y + 40 });
    const guides = page.locator('[data-snap-guides] line[data-guide="align"]');
    await expect(guides).toHaveCount(1);
    await workbench.page.mouse.up();
    await expect(guides).toHaveCount(0);
    await expect.poll(async () => (await workbench.rectOf(moving.cardId)).y).not.toBe(MOVING.y);
    expectRectNear(await workbench.rectOf(moving.cardId), {
      ...MOVING,
      x: ANCHOR.x,
      y: MOVING.y + 40,
    });
    expect((await workbench.rectOf(moving.cardId)).x).toBe(ANCHOR.x);
  });

  test('按住 ⌘ 拖：不吸、不出线，落在指针下面', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, ANCHOR);
    const moving = await workbench.placeCard(CARDS.counter, MOVING);
    const grab = await workbench.grabPoint(moving.cardId);
    await page.keyboard.down('Meta');
    await workbench.liftAndMoveTo(grab, { x: grab.x + 5, y: grab.y + 40 });
    await expect(page.locator('[data-snap-guides] line')).toHaveCount(0);
    await workbench.page.mouse.up();
    await page.keyboard.up('Meta');
    await expect.poll(async () => (await workbench.rectOf(moving.cardId)).y).not.toBe(MOVING.y);
    expectRectNear(await workbench.rectOf(moving.cardId), {
      ...MOVING,
      x: MOVING.x + 5,
      y: MOVING.y + 40,
    });
  });

  test('挨着别的卡右边放：差 3 像素就吸成 12 像素的缝，缝里标着「12」', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, ANCHOR);
    const near = { ...MOVING, x: ANCHOR.x + ANCHOR.w + 40, y: ANCHOR.y };
    const moving = await workbench.placeCard(CARDS.counter, near);
    const grab = await workbench.grabPoint(moving.cardId);
    // 往左挪 25：左边离别的卡右边 15，比 12 像素缝多 3
    await workbench.liftAndMoveTo(grab, { x: grab.x - 25, y: grab.y });
    await expect(page.locator('[data-snap-guides] text')).toHaveText(String(CARD_GAP));
    await workbench.page.mouse.up();
    await expect
      .poll(async () => (await workbench.rectOf(moving.cardId)).x)
      .toBe(ANCHOR.x + ANCHOR.w + CARD_GAP);
  });

  test('拖右边改大小：右边离别的卡右边差 6 像素就吸上', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, ANCHOR);
    const moving = await workbench.placeCard(CARDS.counter, MOVING);
    const east = await workbench.centerOf(workbench.resizeHandle(moving.cardId, 'e'));
    // 右边从 360 拖到 394，离 400 差 6
    await workbench.drag(east, { x: east.x + 34, y: east.y });
    await expect
      .poll(async () => (await workbench.rectOf(moving.cardId)).w)
      .toBe(ANCHOR.x + ANCHOR.w - MOVING.x);
  });
});
