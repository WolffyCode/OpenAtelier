import { expect, test } from '@openatelier/testkit/e2e';
import type { Page } from '@playwright/test';
import { CARD_GAP, CARDS } from '../canvas-shell/workbench-page.ts';
import {
  canvasRecord,
  contentTab,
  counterState,
  listRecord,
  seedCard,
  noteState,
  snapshotOf,
  StoragePage,
  type SeedTabState,
} from './storage-page.ts';

test.use({ locale: 'zh-CN' });

const CANVAS_ID = 'canvas_cold_start';
const CARD_COUNT = 20;
const TABS_PER_CARD = 3;
const SLOTS_PER_ROW = 6;
// 每张卡 188 × 148 像素，六张一行挨着排满这一屏
const SLOT = { w: 188, h: 148 };
// 需求 0004：从开始读存储到最后一张看得见的卡画出来不超过 300 毫秒（测试构建，开发机）
const COLD_START_LIMIT_MS = 300;
// 刷新几次、取中位数：一次冷启动里偶尔碰上一次垃圾回收，不代表平时的样子
const RUN_COUNT = 5;
const HALF = 2;
const TIMING_KEY = 'openatelierE2eColdStart';
// main.tsx 在开始读存储前打的 performance mark
const STORAGE_READ_MARK = 'openatelier:storage-read-start';

/** 二十张卡挨着排满这一屏：每行六张，每张三个页签；第一个页签便签和计数器轮流，后两个是计数器，都存着内容。 */
function twentyCardsSnapshot() {
  const cards: ReturnType<typeof seedCard>[] = [];
  const tabStates: SeedTabState[] = [];
  for (let index = 0; index < CARD_COUNT; index += 1) {
    const rect = {
      x: (index % SLOTS_PER_ROW) * (SLOT.w + CARD_GAP),
      y: Math.floor(index / SLOTS_PER_ROW) * (SLOT.h + CARD_GAP),
      ...SLOT,
    };
    const isNoteFirst = index % HALF === 0;
    const tabs = Array.from({ length: TABS_PER_CARD }, (_, tabIndex) => {
      const isNote = tabIndex === 0 && isNoteFirst;
      return contentTab(`tab_cold_${index}_${tabIndex}`, isNote ? CARDS.note : CARDS.counter);
    });
    cards.push(seedCard({ id: `card_cold_${index}`, rect, tabs }));
    for (const tab of tabs) {
      const at = { tabId: tab.id, canvasId: CANVAS_ID };
      const isNote = tab.component === CARDS.note;
      tabStates.push(isNote ? noteState(at, `第 ${index} 张卡的便签`) : counterState(at, index));
    }
  }
  return snapshotOf({
    list: listRecord([CANVAS_ID]),
    canvases: [canvasRecord({ id: CANVAS_ID, name: '冷启动', cards })],
    tabStates,
  });
}

/**
 * 每次页面加载都从头逐帧看一遍：所有卡的卡框都出现了记一次，每张卡当前页签的内容（便签的输入框、
 * 计数器的数字）都出现了再记一次。记的是那一帧的动画帧回调里的时刻，这一帧随后就画出来。
 */
async function recordColdStart(page: Page): Promise<void> {
  await page.addInitScript(
    ({ key, expected }) => {
      const timing = { framesAt: 0, contentsAt: 0 };
      Reflect.set(globalThis, key, timing);
      const check = (): void => {
        const now = performance.now();
        const frameCount = document.querySelectorAll('[data-card-id]').length;
        const contentCount = document.querySelectorAll(
          '[data-card-id] textarea, [data-card-id] output',
        ).length;
        if (timing.framesAt === 0 && frameCount >= expected) {
          timing.framesAt = now;
        }
        if (contentCount >= expected) {
          timing.contentsAt = now;
          return;
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    },
    { key: TIMING_KEY, expected: CARD_COUNT },
  );
}

/** 这次加载里，从开始读存储到所有卡框、所有卡的内容画出来各用了多少毫秒；还没画完时是 `undefined`。 */
function coldStartOf(page: Page): Promise<{ frames: number; contents: number } | undefined> {
  return page.evaluate(
    ({ key, mark }) => {
      const timing: unknown = Reflect.get(globalThis, key);
      const [start] = performance.getEntriesByName(mark);
      if (typeof timing !== 'object' || timing === null || start === undefined) {
        return undefined;
      }
      const framesAt = Number(Reflect.get(timing, 'framesAt'));
      const contentsAt = Number(Reflect.get(timing, 'contentsAt'));
      if (contentsAt === 0) {
        return undefined;
      }
      return { frames: framesAt - start.startTime, contents: contentsAt - start.startTime };
    },
    { key: TIMING_KEY, mark: STORAGE_READ_MARK },
  );
}

function medianOf(values: readonly number[]): number {
  const sorted = values.toSorted((first, second) => first - second);
  return sorted[Math.floor(sorted.length / HALF)] ?? 0;
}

test.describe('性能：冷启动', () => {
  test('一张画布 20 张卡、每张 3 个页签：从开始读存储到最后一张看得见的卡连内容画出来，不超过 300 毫秒', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await recordColdStart(page);
    const storage = new StoragePage(page);
    await storage.open();
    await storage.seedAndReload(twentyCardsSnapshot());
    await expect(page.locator('[data-card-id]')).toHaveCount(CARD_COUNT);
    // 种进去的数据都校验得过，每次刷新拿编辑权时只把写入权编号加一，读的都是同一份数据
    const runs: { frames: number; contents: number }[] = [];
    for (let run = 0; run < RUN_COUNT; run += 1) {
      await storage.reloadAsEditor();
      await expect.poll(() => coldStartOf(page), { message: '卡片一直没画完' }).toBeDefined();
      const measured = await coldStartOf(page);
      if (measured !== undefined) {
        runs.push(measured);
      }
    }
    const contents = medianOf(runs.map((each) => each.contents));
    const frames = medianOf(runs.map((each) => each.frames));
    testInfo.annotations.push({
      type: '冷启动（毫秒）',
      description: JSON.stringify({ medianContents: contents, medianFrames: frames, runs }),
    });
    expect(runs).toHaveLength(RUN_COUNT);
    expect(contents).toBeLessThanOrEqual(COLD_START_LIMIT_MS);
  });
});
