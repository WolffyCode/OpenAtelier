import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING, WorkbenchPage, expectRectNear } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

const NOTE_RECT = { x: 100, y: 100, w: 400, h: 300 };
// 从 100% 按几下 ⌘- 进缩略档：90 80 70 60 50 都还是照常，第 6 下到 40%
const PRESSES_TO_GLANCE = 6;

test.describe('画布：缩放三档（需求 0189、0217）', () => {
  test('⌘- 每 10% 一档往下跳到 10% 就停，⌘= 往上跳一档，⌘0 回 100%；按钮上的比例跟着变', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, NOTE_RECT);
    const zoomOf = async (): Promise<number> => (await workbench.camera()).zoom;
    for (const expected of [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.1]) {
      await page.keyboard.press('Meta+Minus');
      await expect.poll(zoomOf).toBeCloseTo(expected, 4);
    }
    await expect(page.locator('[data-zoom-level]')).toHaveText('10%');
    await page.keyboard.press('Meta+Equal');
    await expect.poll(zoomOf).toBeCloseTo(0.2, 4);
    await expect(page.locator('[data-zoom-level]')).toHaveText('20%');
    await page.keyboard.press('Meta+0');
    await expect.poll(zoomOf).toBeCloseTo(1, 4);
    await expect(page.locator('[data-zoom-level]')).toHaveText('100%');
  });

  test('点缩放比例出菜单：点「缩小」缩一档', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await page.locator('[data-zoom-level]').click(WITHOUT_SCROLLING);
    await page.getByRole('menuitem', { name: '缩小' }).click(WITHOUT_SCROLLING);
    await expect.poll(async () => (await workbench.camera()).zoom).toBeCloseTo(0.9, 4);
  });

  test('缩小前光标在便签里：⌘- 缩到缩略档以后焦点挪到卡框上，再按键打字改不到便签里（需求 0189）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    await workbench.fillWithoutScrolling(textbox, '原样');
    await expect(textbox).toBeFocused();
    // 100% 往下按到 50% 都还是照常档（需求 0217），按到 40% 才进缩略档
    for (let press = 0; press < PRESSES_TO_GLANCE; press += 1) {
      await page.keyboard.press('Meta+Minus');
    }
    await expect(page.locator('[data-canvas-area]')).toHaveAttribute('data-zoom-tier', 'glance');
    await expect(workbench.card(note.cardId)).toBeFocused();
    // 打英文字母：Playwright 打中文走的是插入文字那条路，Chromium 会把字插进上一个能打字的框，不是真键盘的样子
    await page.keyboard.type('x');
    await expect(textbox).toHaveValue('原样');
  });

  test('50% 还是照常档：便签里能打字（需求 0217）', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    await workbench.setCamera({ x: 0, y: 0, zoom: 0.5 });
    await expect(page.locator('[data-canvas-area]')).toHaveAttribute('data-zoom-tier', 'full');
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    await textbox.click(WITHOUT_SCROLLING);
    await page.keyboard.type('x');
    await expect(textbox).toHaveValue('x');
  });

  test('缩略档（40%）：按住便签的内容拖是挪整张卡、不选字；双击卡飞回 100%', async ({ page }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    await workbench.setCamera({ x: 0, y: 0, zoom: 0.4 });
    await expect(page.locator('[data-canvas-area]')).toHaveAttribute('data-zoom-tier', 'glance');
    const textbox = workbench.card(note.cardId).getByRole('textbox', { name: '便签' });
    const from = await workbench.centerOf(textbox);
    await workbench.drag(from, { x: from.x + 60, y: from.y + 40 });
    await expect.poll(async () => (await workbench.rectOf(note.cardId)).x).not.toBe(NOTE_RECT.x);
    // 屏幕上挪 60 × 40，缩到 40% 时世界里挪 150 × 100
    expectRectNear(await workbench.rectOf(note.cardId), {
      ...NOTE_RECT,
      x: NOTE_RECT.x + 150,
      y: NOTE_RECT.y + 100,
    });
    await expect(textbox).not.toBeFocused();

    const center = await workbench.centerOf(workbench.card(note.cardId));
    await workbench.page.mouse.dblclick(center.x, center.y);
    await expect.poll(async () => (await workbench.camera()).zoom).toBeCloseTo(1, 4);
    await expect(page.locator('[data-canvas-area]')).toHaveAttribute('data-zoom-tier', 'full');
  });

  test('减少动态效果时缩放换档：没有元素起过渡（主题把时长定成 0；0.01ms 会让所有卡一起起过渡，一帧一百多毫秒，需求 0218）', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.placeCard(CARDS.note, NOTE_RECT);
    await workbench.placeCard(CARDS.counter, { ...NOTE_RECT, x: NOTE_RECT.x + 500 });
    await page.evaluate(() => {
      const started: string[] = [];
      Reflect.set(globalThis, 'startedTransitions', started);
      document.addEventListener(
        'transitionrun',
        (event) => started.push(event instanceof TransitionEvent ? event.propertyName : ''),
        true,
      );
    });
    const area = page.locator('[data-canvas-area]');
    await workbench.setCamera({ x: 0, y: 0, zoom: 0.2 });
    await expect(area).toHaveAttribute('data-zoom-tier', 'summary');
    await workbench.setCamera({ x: 0, y: 0, zoom: 1 });
    await expect(area).toHaveAttribute('data-zoom-tier', 'full');
    const started: unknown = await page.evaluate(() =>
      Reflect.get(globalThis, 'startedTransitions'),
    );
    expect(started).toEqual([]);
  });

  test('摘要档（20%）：标题栏藏起来、盖上摘要面写页签名；放大回 100% 摘要面就没了', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, NOTE_RECT);
    await workbench.setCamera({ x: 0, y: 0, zoom: 0.2 });
    await expect(page.locator('[data-canvas-area]')).toHaveAttribute('data-zoom-tier', 'summary');
    const summary = page.locator(`[data-card-summary="${note.cardId}"]`);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('便签');
    await expect(workbench.header(note.cardId)).toBeHidden();

    await workbench.setCamera({ x: 0, y: 0, zoom: 1 });
    await expect(summary).toHaveCount(0);
    await expect(workbench.header(note.cardId)).toBeVisible();
  });
});
