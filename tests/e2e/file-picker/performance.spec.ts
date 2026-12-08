// 文件选择器的性能（需求 0035「端到端」）：真 host 上 5000 项的目录，量真界面（需求 0042）上的开销：弹层、模型、只画看得见的列表。
// 量帧率这类用例要独占机器，不进合并检查，用 pnpm test:perf 在机器空闲时跑（docs/testing.md「性能测试」）。
// 时刻都由页面自己记：浏览器和测试进程之间一来一回就能耗掉几百毫秒
import { join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { fillDirectory, type HostProcess } from '@openatelier/testkit/node';
import { connectHost } from '@openatelier/testkit/e2e';
import { HOST_START_TIMEOUT_MS, startPickerHost, waitListed } from './picker-page.ts';

const ENTRY_COUNT = 5000;
const FIRST_SCREEN_BUDGET_MS = 200;
const KEYSTROKE_BUDGET_MS = 16;
const P95 = 0.95;
// 每一下都让列表变：先一个字一个字收窄，再一个字一个字放宽
const KEYS = ['4', '9', '9', 'Backspace', 'Backspace', 'Backspace'];
const ROUNDS = 4;
// 建 5000 个文件在忙的机器上要几秒
const SETUP_TIMEOUT_MS = 60_000;

declare global {
  // 页面里记下的每一下按键到列表更新的毫秒数；只在这个用例里挂上
  var openatelierFilterLatencies: number[] | undefined;
}

let host: HostProcess;
let bigDirectory: string;

test.use({ locale: 'zh-CN' });

test.beforeAll(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS + SETUP_TIMEOUT_MS);
  host = await startPickerHost();
  const directory = join(host.userHome, 'big');
  await fillDirectory(directory, ENTRY_COUNT);
  bigDirectory = await realpath(directory);
});

test.afterAll(async () => {
  await host.stop();
});

function percentile(values: readonly number[], fraction: number): number {
  const sorted = values.toSorted((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * fraction) - 1] ?? Number.POSITIVE_INFINITY;
}

test('5000 项的目录：从 pick 到第一屏画出来不超过 200 ms，过滤框按键到列表更新 p95 不超过 16 ms', async ({
  page,
}) => {
  const hostId = await connectHost(page, host);
  const options = {
    hostId,
    mode: 'directory',
    title: '性能',
    confirmLabel: '选',
    startPath: bigDirectory,
  } as const;

  // 第一屏：从调 pick 起，到列表里画出了行、下一帧到来为止
  const firstScreenMs = await page.evaluate(async (given) => {
    const hook = globalThis.openatelierTest;
    if (hook === undefined) {
      throw new Error('测试钩子没挂上');
    }
    const startedAt = performance.now();
    void hook.filePicker.pick(given);
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (document.querySelector('[role="option"]') !== null) {
          observer.disconnect();
          requestAnimationFrame(() => resolve());
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    return performance.now() - startedAt;
  }, options);
  test.info().annotations.push({ type: '第一屏', description: `${firstScreenMs.toFixed(1)} ms` });
  expect(firstScreenMs).toBeLessThanOrEqual(FIRST_SCREEN_BUDGET_MS);
  await waitListed(page, bigDirectory);

  // 按键：页面自己记按下的时刻和内容区变了的时刻，每一下等内容区变了再按下一下。有搜索词时列表换成搜索结果
  // （需求 0044），所以看的是装着它们的内容区，不是开头那个列表
  await page.evaluate(() => {
    const filter = document.querySelector<HTMLInputElement>('input[aria-label="搜索"]');
    const content = document.querySelector('[role="listbox"]')?.parentElement;
    if (filter === null || content === null || content === undefined) {
      throw new Error('没找到搜索框或者内容区');
    }
    const latencies: number[] = [];
    let pressedAt: number | undefined;
    filter.addEventListener('keydown', () => {
      pressedAt = performance.now();
    });
    new MutationObserver(() => {
      if (pressedAt !== undefined) {
        latencies.push(performance.now() - pressedAt);
        pressedAt = undefined;
      }
    }).observe(content, { childList: true, subtree: true });
    globalThis.openatelierFilterLatencies = latencies;
    filter.focus({ preventScroll: true });
  });
  const keys = Array.from({ length: ROUNDS }, () => KEYS).flat();
  for (const [index, key] of keys.entries()) {
    await page.keyboard.press(key);
    await expect
      .poll(() => page.evaluate(() => globalThis.openatelierFilterLatencies?.length))
      .toBe(index + 1);
  }
  const latencies = await page.evaluate(() => globalThis.openatelierFilterLatencies ?? []);
  const p95 = percentile(latencies, P95);
  test.info().annotations.push({ type: '按键 p95', description: `${p95.toFixed(1)} ms` });
  expect(p95).toBeLessThanOrEqual(KEYSTROKE_BUDGET_MS);
});
