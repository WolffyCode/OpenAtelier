import { describe, expect, test } from 'vitest';
import {
  findOutOfScopeChanges,
  isBatchBranch,
  isIntegrationBranch,
  isLongLivedBranch,
  isReleaseLineBranch,
  parseWorkBranch,
  scopeOfBranch,
} from './branch.ts';

describe('分支命名', () => {
  test.each([
    'feat/canvas-scroll',
    'fix/chat-tree-search',
    'chore/dev-workflow',
    'spike/hosted-engine',
  ])('合规：%s', (branch) => {
    expect(parseWorkBranch(branch)).toBeDefined();
  });

  test.each([
    'canvas-scroll',
    'feature/canvas',
    'feat/canvas_scroll',
    'feat/Canvas',
    'feat/',
    'feat/a--b',
  ])('不合规：%s', (branch) => {
    expect(parseWorkBranch(branch)).toBeUndefined();
  });
});

describe('并发单位的改动范围', () => {
  test('分支名决定能改哪个目录', () => {
    expect(scopeOfBranch('feat/plugin-agent-tree')).toBe('plugins/agent-tree/');
    expect(scopeOfBranch('feat/package-config')).toBe('packages/config/');
    expect(scopeOfBranch('feat/app-desktop')).toBe('apps/desktop/');
    expect(scopeOfBranch('feat/canvas-scroll')).toBeUndefined();
    expect(scopeOfBranch('fix/plugin-agent-tree')).toBeUndefined();
  });

  test('改了范围外的文件、或改了自己的 package.json，都报出来', () => {
    const changedFiles = [
      'plugins/agent-tree/src/client/views/tree.tsx',
      'plugins/agent-tree/package.json',
      'packages/sdk/src/index.ts',
      'pnpm-lock.yaml',
      'docs/specs/0002-chat-tree.md',
    ];
    expect(findOutOfScopeChanges('feat/plugin-agent-tree', changedFiles)).toEqual([
      'plugins/agent-tree/package.json',
      'packages/sdk/src/index.ts',
      'pnpm-lock.yaml',
    ]);
  });

  test('不受限的分支什么都能改', () => {
    expect(
      findOutOfScopeChanges('feat/contract-chat-items', ['packages/sdk/src/index.ts']),
    ).toEqual([]);
  });
});

test('攒批的批次分支是 batch/<时刻>，不当需求分支查', () => {
  expect(isBatchBranch('batch/20261207-013000')).toBe(true);
  expect(isBatchBranch('feat/batch-merge')).toBe(false);
  expect(parseWorkBranch('batch/20261207-013000')).toBeUndefined();
});

describe('长期分支（需求 0236）', () => {
  test('alpha、beta、release 是发版用的长期分支', () => {
    for (const branch of ['alpha', 'beta', 'release']) {
      expect(isReleaseLineBranch(branch)).toBe(true);
      expect(isLongLivedBranch(branch)).toBe(true);
    }
  });

  test('next/<简述> 是集成分支，也是长期分支，但不是需求分支', () => {
    expect(isIntegrationBranch('next/plugin-skeleton')).toBe(true);
    expect(isLongLivedBranch('next/plugin-skeleton')).toBe(true);
    expect(isReleaseLineBranch('next/plugin-skeleton')).toBe(false);
    expect(parseWorkBranch('next/plugin-skeleton')).toBeUndefined();
  });

  test.each(['next/', 'next/Plugin', 'next/a--b', 'next/a/b', 'feat/next-x', 'nextx/a'])(
    '不是集成分支：%s',
    (branch) => {
      expect(isIntegrationBranch(branch)).toBe(false);
      expect(isLongLivedBranch(branch)).toBe(false);
    },
  );
});
