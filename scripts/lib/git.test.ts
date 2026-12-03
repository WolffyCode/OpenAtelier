import { afterEach, describe, expect, test } from 'vitest';
import { branchNameOfRef, mergingRef } from './git.ts';

describe('认出正在合进来的引用', () => {
  const originalAction = process.env.GIT_REFLOG_ACTION;
  afterEach(() => {
    if (originalAction === undefined) {
      delete process.env.GIT_REFLOG_ACTION;
    } else {
      process.env.GIT_REFLOG_ACTION = originalAction;
    }
  });

  test('git merge 合一个分支时，从 GIT_REFLOG_ACTION 拿到它', () => {
    process.env.GIT_REFLOG_ACTION = 'merge feat/canvas-scroll';
    expect(mergingRef()).toBe('feat/canvas-scroll');
  });

  test('不在合并中、或者一次合多个引用时，拿不到', () => {
    delete process.env.GIT_REFLOG_ACTION;
    expect(mergingRef()).toBeUndefined();
    process.env.GIT_REFLOG_ACTION = 'pull --ff-only';
    expect(mergingRef()).toBeUndefined();
    process.env.GIT_REFLOG_ACTION = 'merge feat/a feat/b';
    expect(mergingRef()).toBeUndefined();
  });
});

test('远端分支去掉远端名，本地分支原样返回', () => {
  expect(branchNameOfRef('origin/feat/canvas-scroll')).toBe('feat/canvas-scroll');
  // 每个克隆里都有本地的默认分支 alpha
  expect(branchNameOfRef('alpha')).toBe('alpha');
});
