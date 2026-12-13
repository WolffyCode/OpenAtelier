import type { AppUpdateState } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import { isCheckAllowed, lastCheckedTextOf, updateRowsOf } from './update-rows.ts';
import { updateMessages } from './update-text.ts';

// 软件更新那一节的几行（需求 0227、0288）：浮岛和设置的「关于」都照它画
const text = updateMessages.pick('zh-CN');
const RELEASE = {
  version: '0.3.1-beta',
  size: 168_000_000,
  publishedAt: '2026-12-12T08:00:00Z',
  changes: [],
  canvasFormat: 1,
};

function stateOf(overrides: Partial<AppUpdateState> = {}): AppUpdateState {
  return { phase: 'idle', current: '0.3.0-beta', ...overrides };
}

function actionIdsOf(state: AppUpdateState, canInstall = true): string[] {
  return updateRowsOf({ state, text, canInstall }).status?.actions.map(({ id }) => id) ?? [];
}

describe('按状态的那一行', () => {
  test('有新版本：更新（主按钮）、跳过；下好了：重启并安装；下载中带进度', () => {
    const available = updateRowsOf({
      state: stateOf({ phase: 'available', release: RELEASE }),
      text,
      canInstall: true,
    });
    expect(available.status?.actions).toEqual([
      { id: 'download', label: text.updateDownload, isPrimary: true },
      { id: 'skip', label: text.updateSkip, isPrimary: false },
    ]);
    expect(actionIdsOf(stateOf({ phase: 'ready', release: RELEASE }))).toEqual(['install']);
    const downloading = stateOf({
      phase: 'downloading',
      release: RELEASE,
      progress: { received: 45, total: 100 },
    });
    expect(updateRowsOf({ state: downloading, text, canInstall: true }).status?.percent).toBe(45);
  });

  test('失败：带版本能重试，不带版本只能关掉；空闲时没有这一行', () => {
    expect(actionIdsOf(stateOf({ phase: 'failed', release: RELEASE }))).toEqual(['retry']);
    expect(actionIdsOf(stateOf({ phase: 'failed', problem: '网络不通' }))).toEqual(['dismiss']);
    expect(updateRowsOf({ state: stateOf(), text, canInstall: true }).status).toBeNull();
  });

  test('位置不对：Mac 客户端里给在访达中显示、去 GitHub 下载；浏览器页面里不给按钮', () => {
    const translocated = stateOf({ phase: 'blocked', blockedBy: 'translocated' });
    expect(actionIdsOf(translocated)).toEqual(['reveal']);
    expect(actionIdsOf(stateOf({ phase: 'blocked', blockedBy: 'notWritable' }))).toEqual([
      'releases',
    ]);
    expect(actionIdsOf(translocated, false)).toEqual([]);
  });
});

test('最后一行：有上一个版本能回去；没有时 Mac 客户端里指去 GitHub，浏览器页面里只写一句', () => {
  const previous = { version: '0.2.9-beta', canvasFormat: 1 };
  const withPrevious = updateRowsOf({ state: stateOf({ previous }), text, canInstall: true });
  expect(withPrevious.previous.actions.map(({ id }) => id)).toEqual(['goBack']);
  const none = updateRowsOf({ state: stateOf(), text, canInstall: true });
  expect(none.previous.actions.map(({ id }) => id)).toEqual(['releases']);
  const browser = updateRowsOf({ state: stateOf(), text, canInstall: false });
  expect(browser.previous.actions).toEqual([]);
});

test('检查更新：正在查、正在下、不查时点不了；上次检查写成多久以前，没查过另写', () => {
  expect(isCheckAllowed(stateOf({ phase: 'checking' }))).toBe(false);
  expect(isCheckAllowed(stateOf({ phase: 'upToDate' }))).toBe(true);
  expect(lastCheckedTextOf(stateOf(), text, 0)).toBe(text.updateNeverChecked);
  const checkedAt = '2026-12-12T08:00:00Z';
  const tenMinutesLater = Date.parse(checkedAt) + 10 * 60 * 1000;
  expect(lastCheckedTextOf(stateOf({ lastCheckedAt: checkedAt }), text, tenMinutesLater)).toMatch(
    /10/,
  );
});

test('副句（设置稿第 4.5 节，0288 一审 S3）：下载中、两种失败、上一个版本、被撤回各写一句', () => {
  const detailOf = (state: AppUpdateState): string | undefined =>
    updateRowsOf({ state, text, canInstall: true }).status?.detail;
  const progress = { received: 62, total: 100 };
  expect(detailOf(stateOf({ phase: 'downloading', release: RELEASE, progress }))).toBe(
    '在后台下，关掉设置也照样下',
  );
  expect(detailOf(stateOf({ phase: 'failed', problem: '网络不通' }))).toBe(
    '检查失败不能重试，过一会儿再点「检查更新」',
  );
  expect(detailOf(stateOf({ phase: 'failed', release: RELEASE, progress }))).toBe(
    '什么都没装；重试从 62% 接着下',
  );
  expect(detailOf(stateOf({ phase: 'failed', release: RELEASE }))).toBe('什么都没装；可以重试');
  const previous = { version: '0.2.9-beta', canvasFormat: 1 };
  expect(
    updateRowsOf({ state: stateOf({ previous }), text, canInstall: true }).previous.detail,
  ).toBe('上一个版本还留着；新版起不来时也会自动回到它');
  const withdrawnOf = (overrides: Partial<AppUpdateState>): string | undefined =>
    updateRowsOf({
      state: stateOf({ withdrawnCurrent: { reason: '有个崩溃' }, ...overrides }),
      text,
      canInstall: true,
    }).withdrawn?.detail;
  expect(withdrawnOf({ phase: 'available', release: RELEASE })).toBe(
    '正在用的照常能用；建议更新到 0.3.1-beta',
  );
  expect(withdrawnOf({ previous })).toBe('正在用的照常能用；建议回到上一个版本');
  expect(withdrawnOf({})).toBe('正在用的照常能用');
});
