import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

const BOTTOM = { x: 40, y: 40, w: 300, h: 220 };
// 叠在 BOTTOM 右下：往右挪最近
const TOP = { x: 300, y: 80, w: 300, h: 220 };
const FAR = { x: 2600, y: 1400, w: 300, h: 220 };
const GAP = 12;

test.describe('一键整理（需求 0194）', () => {
  test('右键空白处「解开叠住的卡」：上面那张滑到右边、留 12 像素缝；点提示里的「撤销」滑回原处', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const bottom = await workbench.placeCard(CARDS.note, BOTTOM);
    const top = await workbench.placeCard(CARDS.note, TOP);
    const area = await workbench.areaBox();
    await workbench.page.mouse.click(area.x + area.width - 40, area.y + area.height - 80, {
      button: 'right',
    });
    await page.getByRole('menuitem', { name: '解开叠住的卡' }).click(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.rectOf(top.cardId))
      .toEqual({ ...TOP, x: BOTTOM.x + BOTTOM.w + GAP });
    expect(await workbench.rectOf(bottom.cardId)).toEqual(BOTTOM);
    // 卡在屏幕上也滑到了新位置
    await workbench.expectBox(workbench.card(top.cardId), () =>
      workbench.screenBoxOf({ ...TOP, x: BOTTOM.x + BOTTOM.w + GAP }),
    );

    await workbench
      .toast('解开了 1 张叠住的卡')
      .getByRole('button', { name: '撤销' })
      .click(WITHOUT_SCROLLING);
    await expect.poll(() => workbench.rectOf(top.cardId)).toEqual(TOP);
    await workbench.expectBox(workbench.card(top.cardId), () => workbench.screenBoxOf(TOP));
  });

  test('缩放菜单「排成网格」：远处的卡排到一起、谁都不叠，排完看全部；浮岛上点「n 张叠着」解开', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const near = await workbench.placeCard(CARDS.note, BOTTOM);
    const far = await workbench.placeFarCard(CARDS.note, FAR);
    await page
      .getByRole('toolbar', { name: '浮岛' })
      .getByRole('button', { name: /^\d+%$/u })
      .click(WITHOUT_SCROLLING);
    await page.getByRole('menuitem', { name: '排成网格' }).click(WITHOUT_SCROLLING);
    await expect
      .poll(() => workbench.rectOf(far.cardId))
      .toEqual({ ...FAR, x: BOTTOM.x + BOTTOM.w + GAP, y: BOTTOM.y });
    expect(await workbench.rectOf(near.cardId)).toEqual(BOTTOM);
    await expect(workbench.toast('排成了网格')).toBeVisible();
    // 看全部：两张排完在一屏里放得下，镜头挪过去把它们摆在正中
    await expect.poll(async () => (await workbench.camera()).x).toBeLessThan(0);

    await workbench.dispatchCanvas('moveCards', {
      moves: [{ cardId: far.cardId, rect: { ...BOTTOM, x: BOTTOM.x + 100 } }],
    });
    await page.getByRole('button', { name: '2 张叠着' }).click(WITHOUT_SCROLLING);
    await expect(page.getByRole('button', { name: /张叠着$/u })).toHaveCount(0);
  });
});
