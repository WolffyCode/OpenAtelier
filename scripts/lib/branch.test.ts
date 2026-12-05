import { describe, expect, test } from 'vitest';
import { findOutOfScopeChanges, parseWorkBranch, scopeOfBranch } from './branch.ts';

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
    expect(scopeOfBranch('feat/plugin-agents')).toBe('plugins/agents/');
    expect(scopeOfBranch('feat/package-config')).toBe('packages/config/');
    expect(scopeOfBranch('feat/app-desktop')).toBe('apps/desktop/');
    expect(scopeOfBranch('feat/canvas-scroll')).toBeUndefined();
    expect(scopeOfBranch('fix/plugin-agents')).toBeUndefined();
  });

  test('改了范围外的文件、或改了自己的 package.json，都报出来', () => {
    const changedFiles = [
      'plugins/agents/src/client/views/tree.tsx',
      'plugins/agents/package.json',
      'packages/sdk/src/index.ts',
      'pnpm-lock.yaml',
      'docs/specs/0002-chat-tree.md',
    ];
    expect(findOutOfScopeChanges('feat/plugin-agents', changedFiles)).toEqual([
      'plugins/agents/package.json',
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
