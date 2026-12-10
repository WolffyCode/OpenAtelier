import { expect, test, type Page } from '@playwright/test';
import {
  FRAME_COUNT,
  frameLimitOf,
  LONGEST_LIMIT_MS,
  measureFrames,
  summarize,
} from './frame-timing.ts';
import { CARD_GAP, CARDS, WorkbenchPage, type WorldRect } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 设计第 7.3 节的手感指标：一张画布 30 张卡，拖卡、改大小、平移、捏合缩放都要 p95 ≤ 16.7 毫秒、最长一帧 ≤ 50 毫秒
const CARD_COUNT = 30;
const TABS_PER_CARD = 3;
const SLOTS_PER_ROW = 6;
// 六张一行、五行，挨着排满这一屏，底下留一条空白
const SLOT = { w: 188, h: 108 };
// 拖第三行第一张卡：往右上晃，一路压过别的卡
const DRAGGED_INDEX = SLOTS_PER_ROW * 2;
// 平移每帧走这么多像素，正负来回，镜头一直在这一屏附近晃
const PAN_STEP_PX = { x: 24, y: 12 };
// 捏合缩放每帧的增量：触控板捏合给的小增量
const PINCH_DELTA = 4;
// 拖、改大小、平移、缩放来回晃几趟
const SWINGS = 4;
// 第一趟往前晃到一半是第几帧
const HALF_FIRST_SWING_FRAME = Math.floor(FRAME_COUNT / SWINGS / 4);

/** 第 `index` 张卡的位置：六张一行挨着排满。 */
function slotOf(index: number): WorldRect {
  return {
    x: (index % SLOTS_PER_ROW) * (SLOT.w + CARD_GAP) + CARD_GAP,
    y: Math.floor(index / SLOTS_PER_ROW) * (SLOT.h + CARD_GAP) + CARD_GAP,
    ...SLOT,
  };
}

/** 帧序号换成一来一回的摆动：0 → 1 → 0，一共 {@link SWINGS} 趟。 */
function swingOf(frame: number): number {
  return Math.abs(Math.sin((frame / FRAME_COUNT) * Math.PI * SWINGS));
}

/** 摆动的方向：前半趟往前，后半趟往回。 */
function directionOf(frame: number): number {
  return Math.sin((frame / FRAME_COUNT) * Math.PI * 2 * SWINGS) >= 0 ? 1 : -1;
}

async function setUpThirtyCards(workbench: WorkbenchPage): Promise<string[]> {
  const cardIds: string[] = [];
  for (let index = 0; index < CARD_COUNT; index += 1) {
    const { cardId } = await workbench.createCard(index % 2 === 0 ? CARDS.note : CARDS.counter);
    cardIds.push(cardId);
    for (let tab = 1; tab < TABS_PER_CARD; tab += 1) {
      await workbench.dispatchCanvas('addTab', {
        cardId,
        tab: { kind: 'content', component: CARDS.counter, params: {} },
      });
    }
    await workbench.dispatchCanvas('moveCard', { cardId, rect: slotOf(index) });
  }
  await expect(workbench.page.locator('[data-card-id]')).toHaveCount(CARD_COUNT);
  return cardIds;
}

/** 点一下底下的空白，取消选中：没选中卡时滚轮在哪都是平移画布。 */
async function clearSelection(workbench: WorkbenchPage): Promise<{ x: number; y: number }> {
  const area = await workbench.areaBox();
  const blank = { x: area.x + area.width / 2, y: area.y + area.height - CARD_GAP };
  await workbench.page.mouse.click(blank.x, blank.y);
  return blank;
}

async function measureDrag(page: Page, workbench: WorkbenchPage, cardId: string) {
  const start = await workbench.grabPoint(cardId);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const intervals = await measureFrames(page, async (frame) => {
    const swing = swingOf(frame);
    await page.mouse.move(start.x + swing * 400, start.y - swing * 160 + (frame % 20));
  });
  await expect(workbench.card(cardId)).toHaveAttribute('data-lifted', 'true');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  return summarize(intervals);
}

async function measureResize(page: Page, workbench: WorkbenchPage, cardId: string) {
  const corner = await workbench.centerOf(workbench.resizeHandle(cardId, 'se'));
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  const intervals = await measureFrames(page, async (frame) => {
    const growth = swingOf(frame) * 160;
    await page.mouse.move(corner.x + growth, corner.y + growth / 2);
  });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  return summarize(intervals);
}

async function measurePan(workbench: WorkbenchPage, at: { x: number; y: number }) {
  const { page } = workbench;
  await page.mouse.move(at.x, at.y);
  const startX = (await workbench.camera()).x;
  let pannedX = startX;
  const intervals = await measureFrames(page, async (frame) => {
    const direction = directionOf(frame);
    await page.mouse.wheel(PAN_STEP_PX.x * direction, PAN_STEP_PX.y * direction);
    // 晃到第一趟的一半看一眼镜头动了没有：滚轮被吃掉了帧率照样好看，要拦住这种「量的是空转」
    if (frame === HALF_FIRST_SWING_FRAME) {
      pannedX = (await workbench.camera()).x;
    }
  });
  expect(pannedX, '平移量帧率时镜头没动').not.toBe(startX);
  return summarize(intervals);
}

async function measurePinch(page: Page, at: { x: number; y: number }) {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  const intervals = await measureFrames(page, async (frame) => {
    await page.mouse.wheel(0, PINCH_DELTA * directionOf(frame));
  });
  await page.keyboard.up('Control');
  return summarize(intervals);
}

test.describe('性能：一张画布 30 张卡、每张 3 个页签（需求 0186）', () => {
  test('拖卡、改大小、平移、捏合缩放：帧间隔 p95 不超过 16.7 毫秒，最长一帧不超过 50 毫秒', async ({
    page,
    browserName,
  }, testInfo) => {
    test.setTimeout(180_000);
    const workbench = new WorkbenchPage(page);
    // 照真实用户的默认量：动态效果开着（测试帮手默认按「减少动态效果」来）
    await workbench.open({ motion: 'full' });
    const { idle, p95Limit } = await frameLimitOf(page, browserName);
    const cardIds = await setUpThirtyCards(workbench);
    const drag = await measureDrag(page, workbench, cardIds[DRAGGED_INDEX] ?? '');
    const resize = await measureResize(page, workbench, cardIds[0] ?? '');
    const blank = await clearSelection(workbench);
    const pan = await measurePan(workbench, blank);
    expect((await workbench.canvas()).cards).toHaveLength(CARD_COUNT);
    const center = await workbench.centerOf(workbench.canvasArea);
    const pinch = await measurePinch(page, center);
    expect((await workbench.camera()).zoom).not.toBe(1);
    testInfo.annotations.push({
      type: '帧间隔（毫秒）',
      description: JSON.stringify({ idle, drag, resize, pan, pinch }),
    });
    for (const measured of [drag, resize, pan, pinch]) {
      expect(measured.frames).toBeGreaterThanOrEqual(FRAME_COUNT - 1);
      expect(measured.p95).toBeLessThanOrEqual(p95Limit);
      expect(measured.longest).toBeLessThanOrEqual(LONGEST_LIMIT_MS);
    }
  });
});

const SCREENS_ACROSS = 10;
const SCREENS_DOWN = 2;
// 每屏七张卡：上排四张，下排三张宽一些
const SCREEN_SLOTS: readonly WorldRect[] = [
  { x: 0, y: 0, w: 300, h: 260 },
  { x: 312, y: 0, w: 300, h: 260 },
  { x: 624, y: 0, w: 300, h: 260 },
  { x: 936, y: 0, w: 260, h: 260 },
  { x: 0, y: 272, w: 380, h: 300 },
  { x: 392, y: 272, w: 380, h: 300 },
  { x: 784, y: 272, w: 412, h: 300 },
];
// 每帧往右下平移这么多像素：300 帧走过横着 9 屏多、竖着一屏多
const FAR_PAN_STEP_PX = { x: 40, y: 5 };
const SCREENS_PANNED = 9;

test.describe('性能：一张画布 20 屏、每屏 7 张卡（需求 0023、0186）', () => {
  test('一路平移过 9 屏多：帧间隔 p95 不超过 16.7 毫秒，最长一帧不超过 50 毫秒', async ({
    page,
    browserName,
  }, testInfo) => {
    test.setTimeout(240_000);
    const workbench = new WorkbenchPage(page);
    // 照真实用户的默认量：动态效果开着（测试帮手默认按「减少动态效果」来）
    await workbench.open({ motion: 'full' });
    const { idle, p95Limit } = await frameLimitOf(page, browserName);
    const area = await workbench.areaBox();
    // 远处的卡画不出来，不等它出现在页面上：建好直接按命令摆过去
    for (let down = 0; down < SCREENS_DOWN; down += 1) {
      for (let across = 0; across < SCREENS_ACROSS; across += 1) {
        for (const [index, slot] of SCREEN_SLOTS.entries()) {
          const { cardId } = await workbench.createCard(
            (across + index) % 2 === 0 ? CARDS.note : CARDS.counter,
          );
          const rect = { ...slot, x: across * area.width + slot.x, y: down * area.height + slot.y };
          await workbench.dispatchCanvas('moveCard', { cardId, rect });
        }
      }
    }
    expect((await workbench.canvas()).cards).toHaveLength(
      SCREENS_ACROSS * SCREENS_DOWN * SCREEN_SLOTS.length,
    );
    const blank = await clearSelection(workbench);
    await page.mouse.move(blank.x, blank.y);
    const panIntervals = await measureFrames(page, () =>
      page.mouse.wheel(FAR_PAN_STEP_PX.x, FAR_PAN_STEP_PX.y),
    );
    const pan = summarize(panIntervals);
    testInfo.annotations.push({
      type: '帧间隔（毫秒）',
      description: JSON.stringify({ idle, pan }),
    });
    expect((await workbench.camera()).x).toBeGreaterThan(area.width * SCREENS_PANNED);
    expect(pan.p95).toBeLessThanOrEqual(p95Limit);
    expect(pan.longest).toBeLessThanOrEqual(LONGEST_LIMIT_MS);
  });
});

const WIDE_COLUMNS = 10;
const WIDE_ROWS = 6;
const WIDE_SLOT = { w: 300, h: 220 };
const WIDE_GAP = 120;
// 缩小时每帧的捏合增量：一趟往前 37 帧左右，从 100% 一路缩到下限 10% 还停一会儿
const DEEP_PINCH_DELTA = 6;
// 第一趟往前晃到头是第几帧：这时该停在 10%
const FIRST_SWING_TURN_FRAME = Math.floor(FRAME_COUNT / SWINGS / 2) - 1;
const ZOOM_FLOOR = 0.1;

test.describe('性能：一张画布 60 张卡，捏合缩到 10% 再回来（需求 0193）', () => {
  test('缩小时卡一张张挂上来、不在缩放中途挂：帧间隔 p95 不超过 16.7 毫秒，最长一帧不超过 50 毫秒', async ({
    page,
    browserName,
  }, testInfo) => {
    test.setTimeout(240_000);
    const workbench = new WorkbenchPage(page);
    // 照真实用户的默认量：动态效果开着（测试帮手默认按「减少动态效果」来）
    await workbench.open({ motion: 'full' });
    const { idle, p95Limit } = await frameLimitOf(page, browserName);
    for (let row = 0; row < WIDE_ROWS; row += 1) {
      for (let column = 0; column < WIDE_COLUMNS; column += 1) {
        const { cardId } = await workbench.createCard(
          (row + column) % 2 === 0 ? CARDS.note : CARDS.counter,
        );
        const rect = {
          ...WIDE_SLOT,
          x: column * (WIDE_SLOT.w + WIDE_GAP),
          y: row * (WIDE_SLOT.h + WIDE_GAP),
        };
        await workbench.dispatchCanvas('moveCard', { cardId, rect });
      }
    }
    expect((await workbench.canvas()).cards).toHaveLength(WIDE_COLUMNS * WIDE_ROWS);
    const blank = await clearSelection(workbench);
    await page.mouse.move(blank.x, blank.y);
    let deepestZoom = 1;
    await page.keyboard.down('Control');
    const intervals = await measureFrames(page, async (frame) => {
      await page.mouse.wheel(0, DEEP_PINCH_DELTA * directionOf(frame));
      if (frame === FIRST_SWING_TURN_FRAME) {
        deepestZoom = (await workbench.camera()).zoom;
      }
    });
    await page.keyboard.up('Control');
    const pinch = summarize(intervals);
    testInfo.annotations.push({
      type: '帧间隔（毫秒）',
      description: JSON.stringify({ idle, pinch }),
    });
    expect(deepestZoom).toBeCloseTo(ZOOM_FLOOR, 4);
    expect(pinch.frames).toBeGreaterThanOrEqual(FRAME_COUNT - 1);
    expect(pinch.p95).toBeLessThanOrEqual(p95Limit);
    expect(pinch.longest).toBeLessThanOrEqual(LONGEST_LIMIT_MS);
  });
});
