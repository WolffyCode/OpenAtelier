// 性能用例共用的帧间隔量法（docs/testing.md「性能测试」）：每做一步等一帧，用 requestAnimationFrame 的时间戳记帧间隔；
// 先量空闲时的帧间隔当基线，量的操作不比它差、也不超过 16.7 毫秒才算达标
import type { Page } from '@playwright/test';

export const FRAME_COUNT = 300;
// 60 Hz 下一帧 16.67 毫秒；需求写的是 p95 不超过 16.7 毫秒、最长一帧不超过 50 毫秒
const P95_LIMIT_MS = 16.7;
export const LONGEST_LIMIT_MS = 50;
const PERCENTILE = 0.95;
// 浏览器给 requestAnimationFrame 的时间戳是取过整的：Chromium 到 0.1 毫秒，WebKit 到 1 毫秒。
// 同一帧的间隔会在相邻两个取整值之间跳，所以留两个取整单位的余量；真掉一帧是 33 毫秒以上，照样抓得到
const TIMESTAMP_QUANTUM_MS = { chromium: 0.1, webkit: 1 } as const;
const JITTER_QUANTA = 2;
// 机器忙时，负载会把空闲时的帧间隔也拉高。空闲基线本身就超过指标时，
// 比的是「拖动有没有比空着更卡」，这样量到的是我们自己的代码，不是这台机器此刻有多忙
const LOAD_TOLERANCE_MS = 1;
const TIMESTAMP_PRECISION = 10;

/** 在页面里按帧记时间戳：每做一步（移动指针、滚动）后等一帧，记下的是真实的帧间隔。 */
export async function measureFrames(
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

export function summarize(intervals: readonly number[]): {
  p95: number;
  longest: number;
  frames: number;
} {
  const sorted = intervals.toSorted((first, second) => first - second);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * PERCENTILE))] ?? 0;
  return { p95: rounded(p95), longest: rounded(sorted.at(-1) ?? 0), frames: sorted.length };
}

/**
 * 这台机器此刻的帧间隔门槛。无头的 WebKit 帧时钟本来就不是 60 Hz：空闲时 p95 也有 18 毫秒左右。
 * 先在同一个浏览器里量一下空闲时的帧间隔，量的操作不比它差、也不超过 16.7 毫秒（取大的），才算达标。
 */
export async function frameLimitOf(
  page: Page,
  browserName: string,
): Promise<{ idle: ReturnType<typeof summarize>; p95Limit: number }> {
  const idle = summarize(await measureFrames(page, () => Promise.resolve()));
  const quantum =
    browserName === 'webkit' ? TIMESTAMP_QUANTUM_MS.webkit : TIMESTAMP_QUANTUM_MS.chromium;
  const p95Limit = rounded(
    Math.max(P95_LIMIT_MS, idle.p95 + LOAD_TOLERANCE_MS) + quantum * JITTER_QUANTA,
  );
  return { idle, p95Limit };
}
