// 目录树的性能（需求 0074）：真 host 上 50 个文件夹各 1000 个文件，全展开是 5 万多行。量第一次展开、收起再展开、
// 滚过整棵树的帧间隔。量帧率要独占机器，不进合并检查，用 pnpm test:perf 在机器空闲时跑（docs/testing.md「性能测试」）
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { fillDirectory, type HostProcess } from '@openatelier/testkit/node';
import {
  FRAME_COUNT,
  frameLimitOf,
  LONGEST_LIMIT_MS,
  measureFrames,
  summarize,
} from '../canvas-shell/frame-timing.ts';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { HOST_START_TIMEOUT_MS, startPickerHost } from '../file-picker/picker-page.ts';
import { FileTreePage, type FileTreeCard } from './file-tree-page.ts';

const FOLDER_COUNT = 50;
const FILES_PER_FOLDER = 1000;
const ALL_ROWS = FOLDER_COUNT * (FILES_PER_FOLDER + 1);
// 研究定的数：第一次展开 1000 个子项不超过 100 毫秒出现子行，收起再展开不超过一帧
const FIRST_EXPAND_BUDGET_MS = 100;
const TOGGLE_BUDGET_MS = 16.7;
const TOGGLE_ROUNDS = 10;
const P95 = 0.95;
// 每帧滚这么多像素：300 帧滚过 2.7 万像素，一千多行
const SCROLL_PER_FRAME_PX = 90;
// 建 5 万个文件在忙的机器上要几十秒
const SETUP_TIMEOUT_MS = 240_000;
const TEXT_LINE_COUNT = 100_000;
// 每帧滚这么多像素：300 帧滚过 3 万像素，一千六百多行
const TEXT_SCROLL_PER_FRAME_PX = 100;
const TEXT_TEST_TIMEOUT_MS = 120_000;

let host: HostProcess;
let root: string;

test.use({ locale: 'zh-CN' });

test.beforeAll(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS + SETUP_TIMEOUT_MS);
  host = await startPickerHost();
  root = join(host.userHome, 'many');
  for (let index = 0; index < FOLDER_COUNT; index += 1) {
    await fillDirectory(join(root, `folder-${String(index).padStart(2, '0')}`), FILES_PER_FOLDER);
  }
});

test.afterAll(async () => {
  await host.stop();
});

function folderPath(tree: FileTreeCard, index: number): Promise<string> {
  return tree.tree
    .getByRole('treeitem', { name: `folder-${String(index).padStart(2, '0')}`, exact: true })
    .getAttribute('data-path')
    .then((path) => path ?? '');
}

/**
 * 经测试钩子展开或收起一个文件夹，量到界面上这个文件夹下面的行画出来（或者不见了）为止的毫秒数：
 * 模型重拍行、界面重画都在里面；用 MutationObserver 在改完界面的那一刻停表，不多算等下一帧的时间
 */
function timeToggle(
  page: Page,
  toggle: { readonly tabId: string; readonly path: string; readonly isExpanded: boolean },
): Promise<number> {
  return page.evaluate(async (given) => {
    const hook = globalThis.openatelierTest;
    if (hook === undefined) {
      throw new Error('测试钩子没挂上');
    }
    const childSelector = `[data-path^="${given.path}/"]`;
    const isDone = (): boolean =>
      (document.querySelector(childSelector) !== null) === given.isExpanded;
    const startedAt = performance.now();
    const done = new Promise<number>((resolve) => {
      const observer = new MutationObserver(() => {
        if (isDone()) {
          observer.disconnect();
          resolve(performance.now() - startedAt);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    void hook.dispatchTab(given.tabId, 'setExpanded', {
      path: given.path,
      isExpanded: given.isExpanded,
    });
    return done;
  }, toggle);
}

function percentile(values: readonly number[], fraction: number): number {
  const sorted = values.toSorted((left, right) => left - right);
  return sorted[Math.ceil(sorted.length * fraction) - 1] ?? Number.POSITIVE_INFINITY;
}

test('5 万行：第一次展开 1000 项不超过 100 ms，收起再展开 p95 不超过一帧，滚动不比空着时更卡', async ({
  page,
  browserName,
}, testInfo) => {
  test.setTimeout(SETUP_TIMEOUT_MS);
  const workbench = new FileTreePage(page, host);
  await workbench.connect();
  const { idle, p95Limit } = await frameLimitOf(page, browserName);
  const tree = await workbench.openTree(root);
  await expect(workbench.row(tree, 'folder-00')).toBeVisible();

  const firstPath = await folderPath(tree, 0);
  const firstExpandMs = await timeToggle(page, {
    tabId: tree.tabId,
    path: firstPath,
    isExpanded: true,
  });

  // 其余的也都展开，等全部读完
  for (let index = 1; index < FOLDER_COUNT; index += 1) {
    const path = firstPath.replace(/folder-00$/u, `folder-${String(index).padStart(2, '0')}`);
    await workbench.dispatchTab(tree.tabId, 'setExpanded', { path, isExpanded: true });
  }
  await expect
    .poll(
      () =>
        page.evaluate((tabId) => {
          const state: unknown = globalThis.openatelierTest?.tab(tabId)?.state;
          const rows: unknown =
            state === undefined ? undefined : Reflect.get(Object(state), 'rows');
          return Array.isArray(rows) ? rows.length : 0;
        }, tree.tabId),
      { timeout: SETUP_TIMEOUT_MS },
    )
    .toBe(ALL_ROWS);

  const toggles: number[] = [];
  for (let round = 0; round < TOGGLE_ROUNDS; round += 1) {
    const toggle = { tabId: tree.tabId, path: firstPath };
    toggles.push(await timeToggle(page, { ...toggle, isExpanded: false }));
    toggles.push(await timeToggle(page, { ...toggle, isExpanded: true }));
  }

  const scrollIntervals = await measureFrames(page, async () => {
    await tree.tree.evaluate((element, step) => {
      element.scrollTop += step;
    }, SCROLL_PER_FRAME_PX);
  });
  const scroll = summarize(scrollIntervals);
  const toggleP95 = percentile(toggles, P95);
  const report = JSON.stringify({ firstExpandMs, toggleP95, idle, scroll });
  testInfo.annotations.push({ type: '目录树（毫秒）', description: report });
  expect(firstExpandMs).toBeLessThanOrEqual(FIRST_EXPAND_BUDGET_MS);
  expect(toggleP95).toBeLessThanOrEqual(Math.max(TOGGLE_BUDGET_MS, p95Limit));
  expect(scroll.frames).toBeGreaterThanOrEqual(FRAME_COUNT - 1);
  expect(scroll.p95).toBeLessThanOrEqual(p95Limit);
  expect(scroll.longest).toBeLessThanOrEqual(LONGEST_LIMIT_MS);
});

test('10 万行的文本文件：滚动不比空着时更卡', async ({ page, browserName }, testInfo) => {
  test.setTimeout(TEXT_TEST_TIMEOUT_MS);
  const folder = join(host.userHome, 'long-text');
  const lines = Array.from(
    { length: TEXT_LINE_COUNT },
    (_unused, index) => `第 ${String(index)} 行：const value = compute(${String(index)});`,
  );
  await mkdir(folder);
  await writeFile(join(folder, 'long.ts'), lines.join('\n'));
  const workbench = new FileTreePage(page, host);
  await workbench.connect();
  const { idle, p95Limit } = await frameLimitOf(page, browserName);
  const tree = await workbench.openTree(folder);
  await workbench.row(tree, 'long.ts').click(WITHOUT_SCROLLING);
  const scroller = page.getByTestId('text-scroller');
  await expect(scroller.getByText('第 0 行', { exact: false })).toBeVisible();
  const scrollIntervals = await measureFrames(page, async () => {
    await scroller.evaluate((element, step) => {
      element.scrollTop += step;
    }, TEXT_SCROLL_PER_FRAME_PX);
  });
  const scroll = summarize(scrollIntervals);
  testInfo.annotations.push({
    type: '看文件（毫秒）',
    description: JSON.stringify({ idle, scroll }),
  });
  expect(scroll.frames).toBeGreaterThanOrEqual(FRAME_COUNT - 1);
  expect(scroll.p95).toBeLessThanOrEqual(p95Limit);
  expect(scroll.longest).toBeLessThanOrEqual(LONGEST_LIMIT_MS);
});
