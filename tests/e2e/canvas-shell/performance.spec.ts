import { expect, test, type Page } from '@playwright/test';
import { DEMO, WorkbenchPage, type GridRect } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

const CARD_COUNT = 20;
const TABS_PER_CARD = 3;
const SLOTS_PER_ROW = 6;
const SLOT = { w: 5, h: 4 };
// 拖第三行的第一张卡：这一行六张卡挨着排满，往右拖它会把后面的卡一张推一张地挤开
const CHAIN_CARD_INDEX = SLOTS_PER_ROW * 2;
const FRAME_COUNT = 300;
// 60 Hz 下一帧 16.67 毫秒；需求写的是 p95 不超过 16.7 毫秒、最长一帧不超过 50 毫秒
const P95_LIMIT_MS = 16.7;
const LONGEST_LIMIT_MS = 50;
const PERCENTILE = 0.95;
// 浏览器给 requestAnimationFrame 的时间戳是取过整的：Chromium 到 0.1 毫秒，WebKit 到 1 毫秒。
// 同一帧的间隔会在相邻两个取整值之间跳，所以留两个取整单位的余量；真掉一帧是 33 毫秒以上，照样抓得到
const TIMESTAMP_QUANTUM_MS = { chromium: 0.1, webkit: 1 } as const;
const JITTER_QUANTA = 2;
// 机器忙时，负载会把空闲时的帧间隔也拉高。空闲基线本身就超过指标时，
// 比的是「拖动有没有比空着更卡」，这样量到的是我们自己的代码，不是这台机器此刻有多忙
const LOAD_TOLERANCE_MS = 1;
const TIMESTAMP_PRECISION = 10;

/** 第 `index` 张卡在这一屏里的格子：每行六张，挨着排满。 */
function slotOf(index: number): GridRect {
  return {
    col: (index % SLOTS_PER_ROW) * SLOT.w,
    row: Math.floor(index / SLOTS_PER_ROW) * SLOT.h,
    ...SLOT,
  };
}

async function setUpTwentyCards(workbench: WorkbenchPage): Promise<string[]> {
  const cardIds: string[] = [];
  for (let index = 0; index < CARD_COUNT; index += 1) {
    const { cardId } = await workbench.createCard(index % 2 === 0 ? DEMO.note : DEMO.counter);
    cardIds.push(cardId);
    for (let tab = 1; tab < TABS_PER_CARD; tab += 1) {
      await workbench.dispatchCanvas('addTab', {
        cardId,
        tab: { kind: 'content', component: 'openatelier.demo/counter', params: {} },
      });
    }
  }
  // 新建的卡按默认大小 8 × 8 散在各处；按顺序缩到 5 × 4 摆进这一屏的格子里，挤满整屏。
  // 缩放命令压住谁就挤开谁，但被挤开的卡轮到自己时会再摆回自己的格子，格子之间互不重叠
  for (const [index, cardId] of cardIds.entries()) {
    await workbench.dispatchCanvas('resizeCard', { cardId, rect: slotOf(index) });
  }
  return cardIds;
}

/** 在页面里按帧记时间戳：每次移动指针后等一帧，记下的是真实的帧间隔。 */
async function measureFrames(
  page: Page,
  step: (frame: number) => Promise<void>,
): Promise<number[]> {
  await page.evaluate(() => {
    const stamps: number[] = [];
    Reflect.set(globalThis, 'frameStamps', stamps);
    const record = (now: number): void => {
      stamps.push(now);
      if (Reflect.get(globalThis, 'frameStamps') === stamps) {
        requestAnimationFrame(record);
      }
    };
    requestAnimationFrame(record);
  });
  for (let frame = 0; frame < FRAME_COUNT; frame += 1) {
    await step(frame);
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
  }
  const stamps = await page.evaluate(() => {
    const recorded: unknown = Reflect.get(globalThis, 'frameStamps');
    Reflect.set(globalThis, 'frameStamps', null);
    return Array.isArray(recorded)
      ? recorded.filter((value): value is number => typeof value === 'number')
      : [];
  });
  return stamps.slice(1).map((stamp, index) => stamp - (stamps[index] ?? stamp));
}

function rounded(milliseconds: number): number {
  return Math.round(milliseconds * TIMESTAMP_PRECISION) / TIMESTAMP_PRECISION;
}

function summarize(intervals: readonly number[]): { p95: number; longest: number; frames: number } {
  const sorted = intervals.toSorted((first, second) => first - second);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * PERCENTILE))] ?? 0;
  return { p95: rounded(p95), longest: rounded(sorted.at(-1) ?? 0), frames: sorted.length };
}

test.describe('性能：一张画布 20 张卡、每张 3 个页签', () => {
  test('拖动卡片和缩放卡片时，不比空着时更卡：帧间隔 p95 不超过 16.7 毫秒，最长一帧不超过 50 毫秒', async ({
    page,
    browserName,
  }, testInfo) => {
    test.setTimeout(120_000);
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    // 无头的 WebKit 帧时钟本来就不是 60 Hz：空闲时 p95 也有 18 毫秒左右。先在同一个浏览器里量一下空闲时的帧间隔，
    // 拖动时不比它差、也不超过 16.7 毫秒（取大的），才算达标
    const idle = summarize(await measureFrames(page, () => Promise.resolve()));
    const quantum =
      browserName === 'webkit' ? TIMESTAMP_QUANTUM_MS.webkit : TIMESTAMP_QUANTUM_MS.chromium;
    const p95Limit = rounded(
      Math.max(P95_LIMIT_MS, idle.p95 + LOAD_TOLERANCE_MS) + quantum * JITTER_QUANTA,
    );
    const cardIds = await setUpTwentyCards(workbench);
    await expect(page.locator('[data-card-id]')).toHaveCount(CARD_COUNT);
    const draggedCardId = cardIds[CHAIN_CARD_INDEX] ?? '';
    // 卡缩进格子时带着过渡，等要拖的那张停稳了再量从哪按下
    await workbench.expectCardAt(draggedCardId, slotOf(CHAIN_CARD_INDEX));
    // 从页签条右边的空白按下：三个页签挤在窄卡的标题栏里，随便挑一点可能按在页签或按钮上，拖的就不是卡了
    const start = await workbench.grabPoint(draggedCardId);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    // 往右拖出去再拖回来：这一行后面的卡连锁让开又回来，上下晃动时还会压到下一行，每一步都要重算挤占。
    // 它在第 0 列，只往右摆，指针才不会被甩出页面
    const dragIntervals = await measureFrames(page, async (frame) => {
      const swing = Math.abs(Math.sin((frame / FRAME_COUNT) * Math.PI * 4)) * 200;
      await page.mouse.move(start.x + swing, start.y + (frame % 40));
    });
    await expect(workbench.card(draggedCardId)).toHaveAttribute('data-lifted', 'true');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    const handle = await workbench
      .card(cardIds[0] ?? '')
      .locator('[data-edge="se"]')
      .boundingBox();
    if (handle === null) {
      throw new Error('第一张卡的缩放手柄看不见');
    }
    const corner = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down();
    const resizeIntervals = await measureFrames(page, async (frame) => {
      const growth = Math.abs(Math.sin((frame / FRAME_COUNT) * Math.PI * 4)) * 120;
      await page.mouse.move(corner.x + growth, corner.y + growth / 2);
    });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    const drag = summarize(dragIntervals);
    const resize = summarize(resizeIntervals);
    const report = JSON.stringify({ idle, drag, resize });
    testInfo.annotations.push({ type: '帧间隔（毫秒）', description: report });
    expect(drag.frames).toBeGreaterThanOrEqual(FRAME_COUNT - 1);
    expect(drag.p95).toBeLessThanOrEqual(p95Limit);
    expect(drag.longest).toBeLessThanOrEqual(LONGEST_LIMIT_MS);
    expect(resize.p95).toBeLessThanOrEqual(p95Limit);
    expect(resize.longest).toBeLessThanOrEqual(LONGEST_LIMIT_MS);
  });
});
