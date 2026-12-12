import { expect, test } from '@openatelier/testkit/e2e';
import type { Locator, Page } from '@playwright/test';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage, type Box, type Point } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 浮岛离画布区边上 12（设计第 10.2 节）
const MARGIN = 12;
// 放大的卡让开浮岛那一条：浮岛在下边让 56
const HORIZONTAL_BAND = 56;
// 拖动时一步挪多远：分几步走，拖动中的位置每一步都核对得到
const STEPS = 6;

function islandOf(page: Page): Locator {
  return page.locator('[data-island-edge]');
}

function centerOf(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** 按住握把，分几步拖到 `to`；不松手。 */
async function pressGripAndMove(workbench: WorkbenchPage, to: Point): Promise<void> {
  const grip = await workbench.boxOf(islandOf(workbench.page).locator('[data-island-grip]'));
  const from = centerOf(grip);
  await workbench.page.mouse.move(from.x, from.y);
  await workbench.page.mouse.down();
  for (let step = 1; step <= STEPS; step += 1) {
    const x = from.x + ((to.x - from.x) * step) / STEPS;
    const y = from.y + ((to.y - from.y) * step) / STEPS;
    await workbench.page.mouse.move(x, y);
  }
}

async function expectIslandAtBottomRight(workbench: WorkbenchPage): Promise<void> {
  const area = await workbench.boxOf(workbench.canvasArea);
  await expect
    .poll(async () => {
      const island = await workbench.boxOf(islandOf(workbench.page));
      return [island.x + island.width, island.y + island.height].map(Math.round);
    })
    .toEqual([Math.round(area.x + area.width - MARGIN), Math.round(area.y + area.height - MARGIN)]);
}

test.describe('浮岛（需求 0195）', () => {
  test('拖握把：浮岛跟着指针走、虚线框标出会贴到哪；松手竖着贴在左边；刷新还在左边；双击握把回右下角', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expectIslandAtBottomRight(workbench);
    const area = await workbench.boxOf(workbench.canvasArea);
    const leftMiddle = { x: area.x + 30, y: area.y + area.height / 2 };
    await pressGripAndMove(workbench, leftMiddle);
    await expect(page.locator('[data-island-layer] > [data-shown="true"]')).toBeVisible();
    const dragging = await workbench.boxOf(islandOf(page));
    expect(dragging.x).toBeLessThan(area.x + 40);
    await workbench.page.mouse.up();
    await expect(islandOf(page)).toHaveAttribute('data-island-edge', 'left');
    await expect(islandOf(page)).toHaveAttribute('data-orientation', 'vertical');
    await expect(page.locator('[data-island-layer] > [data-shown="true"]')).toHaveCount(0);

    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await expect(islandOf(page)).toHaveAttribute('data-island-edge', 'left');
    await expect
      .poll(async () => Math.round((await workbench.boxOf(islandOf(page))).x))
      .toBe(Math.round(area.x + MARGIN));

    await islandOf(page).locator('[data-island-grip]').dblclick(WITHOUT_SCROLLING);
    await expect(islandOf(page)).toHaveAttribute('data-island-edge', 'bottom');
    await expectIslandAtBottomRight(workbench);
  });

  test('⌘\\ 收成圆点，再按一次回来；点圆点也回来', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expectIslandAtBottomRight(workbench);
    const dot = page.getByRole('button', { name: /浮层藏起来了/ });
    await page.keyboard.press('Meta+Backslash');
    await expect(dot).toBeVisible();
    await expect(islandOf(page)).toHaveCSS('visibility', 'hidden');
    await page.keyboard.press('Meta+Backslash');
    await expect(islandOf(page)).toHaveCSS('visibility', 'visible');
    await page.keyboard.press('Meta+Backslash');
    await dot.click(WITHOUT_SCROLLING);
    await expect(islandOf(page)).toHaveCSS('visibility', 'visible');
    await expect(page.getByRole('toolbar', { name: '浮岛' })).toBeVisible();
  });

  test('放大一张卡：卡让开浮岛那一条，浮岛不盖住卡里的东西', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const card = await workbench.placeCard(CARDS.note, { x: 20, y: 20, w: 300, h: 200 });
    const area = await workbench.boxOf(workbench.canvasArea);
    await workbench.dispatchCanvas('maximizeCard', { cardId: card.cardId });
    await expect
      .poll(async () => {
        const box = await workbench.boxOf(workbench.card(card.cardId));
        return Math.round(box.y + box.height);
      })
      .toBe(Math.round(area.y + area.height - HORIZONTAL_BAND));
    const island = await workbench.boxOf(islandOf(page));
    const cardBox = await workbench.boxOf(workbench.card(card.cardId));
    expect(island.y).toBeGreaterThanOrEqual(cardBox.y + cardBox.height);
  });
});
