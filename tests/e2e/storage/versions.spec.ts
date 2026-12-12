import { expect, test } from '@openatelier/testkit/e2e';
import { CARDS, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { StoragePage, storedCanvas } from './storage-page.ts';

test.use({ locale: 'zh-CN' });

const READ_ONLY_ERROR = /只读/;

test.describe('版本', () => {
  test('别的页面换了新版本的数据：这边关掉连接、转成只读，提示刷新；刷新后版本对不上，整个库当没有，从默认画布开始照常编辑', async ({
    page,
  }) => {
    const storage = new StoragePage(page);
    await storage.open();
    const counter = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await storage.dispatchTab(counter.tabId, 'increment', {});
    await storage.settle();

    await storage.bumpVersion();
    await storage.expectStatus({ mode: 'read-only', reason: 'upgraded-elsewhere' });
    await expect(storage.banner).toContainText('另一个页面换了新版本的数据，请刷新');
    const reloadButton = storage.banner.getByRole('button', { name: '刷新', exact: true });
    await expect(reloadButton).toBeVisible();
    await expect(storage.card(counter.cardId).getByRole('button', { name: '加一' })).toBeDisabled();
    await expect(storage.dispatchTab(counter.tabId, 'increment', {})).rejects.toThrow(
      READ_ONLY_ERROR,
    );

    const reloaded = page.waitForEvent('load');
    await reloadButton.click(WITHOUT_SCROLLING);
    await reloaded;
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await storage.expectStatus({ mode: 'editing', problem: null });
    await expect(storage.banner).toHaveCount(0);
    expect((await storage.canvasList()).canvases.map((canvas) => canvas.name)).toEqual(['主页']);
    expect((await storage.canvas()).cards).toEqual([]);
    expect(await storage.tab(counter.tabId)).toBeUndefined();
    // 之后正常写
    const fresh = await storage.placeCard(CARDS.counter, { x: 0, y: 0, w: 308, h: 228 });
    await storage.settle();
    const canvasId = (await storage.canvasList()).activeCanvasId ?? '';
    expect(storedCanvas(await storage.dump(), canvasId)).toMatchObject({
      cards: [expect.objectContaining({ id: fresh.cardId })],
    });
  });
});
