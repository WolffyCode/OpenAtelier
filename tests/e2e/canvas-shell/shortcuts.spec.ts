import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

const NOTE_RECT = { x: 40, y: 40, w: 300, h: 200 };
const COUNTER_RECT = { x: 380, y: 40, w: 240, h: 200 };
// 离开卡远远的一处：镜头挪到这里，卡就不在眼前了
const FAR_CAMERA = { x: 6000, y: 4000, zoom: 1 };

test.describe('外壳的快捷键：重开、关整张卡、切页签、切画布（需求 0198）', () => {
  test('⇧⌘W 关掉整张焦点卡；镜头挪走以后 ⇧⌘T 把它开回原来的位置，镜头跟过去', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    const counter = await workbench.placeCard(CARDS.counter, COUNTER_RECT);
    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await page.keyboard.press('Meta+Shift+W');
    await expect(workbench.card(note.cardId)).toHaveCount(0);
    expect((await workbench.canvas()).cards.map((card) => card.id)).toEqual([counter.cardId]);

    await workbench.setCamera(FAR_CAMERA);
    await page.keyboard.press('Meta+Shift+T');
    await workbench.expectCardAt(note.cardId, NOTE_RECT);
    await expect(workbench.card(note.cardId)).toBeInViewport();
  });

  test('⌃Tab、⌃⇧Tab 在焦点卡的页签里转圈，光标在文字框里也能切；⌘W 关掉的页签 ⇧⌘T 插回原位置', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    const counterTab = await workbench.addTab(note.cardId, CARDS.counter);
    const lastTab = await workbench.addTab(note.cardId, CARDS.note);
    await workbench.tabButton(note.tabId).click(WITHOUT_SCROLLING);
    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);

    await page.keyboard.press('Control+Tab');
    await expect.poll(() => workbench.isTabActive(counterTab)).toBe(true);
    await page.keyboard.press('Control+Shift+Tab');
    await expect.poll(() => workbench.isTabActive(note.tabId)).toBe(true);
    await page.keyboard.press('Control+Shift+Tab');
    await expect.poll(() => workbench.isTabActive(lastTab)).toBe(true);

    await page.keyboard.press('Control+Shift+Tab');
    await expect.poll(() => workbench.isTabActive(counterTab)).toBe(true);
    await page.keyboard.press('Meta+W');
    await expect.poll(() => workbench.tabIdsOf(note.cardId)).toEqual([note.tabId, lastTab]);
    await page.keyboard.press('Meta+Shift+T');
    await expect.poll(async () => (await workbench.tabIdsOf(note.cardId)).length).toBe(3);
    expect(await workbench.componentsOf(note.cardId)).toEqual([
      CARDS.note,
      CARDS.counter,
      CARDS.note,
    ]);
  });

  test('⌘1…⌘8 切到第几张画布，⌘9 切到最后一张', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.dispatchCanvasList('createCanvas', { name: '第二张', icon: 'code' });
    await workbench.dispatchCanvasList('createCanvas', { name: '第三张', icon: 'code' });
    const [first, second, third] = (await workbench.canvasList()).canvases.map(({ id }) => id);
    const activeCanvas = async (): Promise<string | null> =>
      (await workbench.canvasList()).activeCanvasId;

    await page.keyboard.press('Meta+1');
    await expect.poll(activeCanvas).toBe(first);
    await page.keyboard.press('Meta+9');
    await expect.poll(activeCanvas).toBe(third);
    await page.keyboard.press('Meta+2');
    await expect.poll(activeCanvas).toBe(second);
  });
});
