import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

const NEAR = { x: 40, y: 40, w: 300, h: 220 };
const FAR = { x: 5000, y: 3000, w: 300, h: 220 };

/** 这张卡此刻整个在画布区里看得见。 */
async function isFullyInView(workbench: WorkbenchPage, cardId: string): Promise<boolean> {
  const area = await workbench.areaBox();
  const box = await workbench.card(cardId).boundingBox();
  if (box === null) {
    return false;
  }
  const isInsideX = box.x >= area.x - 1 && box.x + box.width <= area.x + area.width + 1;
  const isInsideY = box.y >= area.y - 1 && box.y + box.height <= area.y + area.height + 1;
  return isInsideX && isInsideY;
}

test.describe('找卡（需求 0191）', () => {
  test('⌘E ↩ 回到上一张选中过的卡：远处的卡飞回眼前、选中它', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const far = await workbench.placeFarCard(CARDS.note, FAR);
    const near = await workbench.placeCard(CARDS.note, NEAR);
    // 先选中远处那张，再回来选中近处这张
    await workbench.setCamera({ x: FAR.x - 40, y: FAR.y - 40, zoom: 1 });
    await workbench.card(far.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await workbench.setCamera({ x: 0, y: 0, zoom: 1 });
    await workbench.card(near.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await page.keyboard.press('Meta+E');
    const finder = page.getByRole('dialog', { name: '找卡片' });
    await expect(finder.getByRole('textbox', { name: '找卡片' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(finder).toHaveCount(0);
    await expect.poll(() => isFullyInView(workbench, far.cardId)).toBe(true);
    await expect(workbench.card(far.cardId)).toHaveAttribute('data-focused', 'true');
  });

  test('⇧⌘1 看全部：近处和远处的卡都到眼前；⇧⌘2 对准选中的卡', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const near = await workbench.placeCard(CARDS.note, NEAR);
    const far = await workbench.placeFarCard(CARDS.note, FAR);
    await page.keyboard.press('Meta+Shift+Digit1');
    await expect.poll(() => isFullyInView(workbench, far.cardId)).toBe(true);
    expect(await isFullyInView(workbench, near.cardId)).toBe(true);
    expect((await workbench.camera()).zoom).toBeLessThan(1);

    await workbench.card(near.cardId).click(WITHOUT_SCROLLING);
    await page.keyboard.press('Meta+Shift+Digit2');
    await expect.poll(async () => (await workbench.camera()).zoom).toBe(1);
    await expect.poll(() => isFullyInView(workbench, near.cardId)).toBe(true);
  });

  test('小地图：按住往右拖，镜头跟着往右走、缩放不变；关掉以后不画', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, NEAR);
    await workbench.placeFarCard(CARDS.note, FAR);
    const minimap = page.locator('[data-minimap]');
    await expect(minimap).toBeVisible();
    // 等它长出来的动画播完再量
    await expect.poll(async () => (await minimap.boundingBox())?.width).toBe(212);
    const box = await minimap.boundingBox();
    if (box === null) {
      throw new Error('小地图没画出来');
    }
    const before = await workbench.camera();
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await workbench.drag(from, { x: from.x + 40, y: from.y });
    const after = await workbench.camera();
    expect(after.x).toBeGreaterThan(before.x);
    expect(after.zoom).toBe(before.zoom);
    await page.getByRole('button', { name: '小地图' }).click(WITHOUT_SCROLLING);
    await expect(minimap).toHaveCount(0);
  });
});
