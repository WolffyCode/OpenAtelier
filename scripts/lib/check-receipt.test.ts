import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readReceipt, worktreeTree, writeReceipt } from './check-receipt.ts';

// 凭据记的是「被检查的那棵树」，所以这些用例都在临时仓库里改文件、看指纹变不变
let repo = '';
let previousCwd = '';
let previousCache: string | undefined;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
}

beforeEach(() => {
  previousCwd = process.cwd();
  // 凭据写进临时缓存目录，不碰本机真正的那一份，用例之间也互不影响
  previousCache = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), 'openatelier-cache-'));
  repo = mkdtempSync(join(tmpdir(), 'openatelier-receipt-'));
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', '测试');
  writeFileSync(join(repo, 'a.txt'), 'hello', 'utf8');
  git('add', '-A');
  git('commit', '-qm', 'chore: 起个头');
  process.chdir(repo);
});

afterEach(() => {
  process.chdir(previousCwd);
  rmSync(process.env.XDG_CACHE_HOME ?? '', { recursive: true, force: true });
  if (previousCache === undefined) {
    Reflect.deleteProperty(process.env, 'XDG_CACHE_HOME');
  } else {
    process.env.XDG_CACHE_HOME = previousCache;
  }
  rmSync(repo, { recursive: true, force: true });
});

describe('工作树的指纹', () => {
  test('什么都没改时，两次算出来一样', () => {
    expect(worktreeTree()).toBe(worktreeTree());
  });

  test('改了文件内容就变', () => {
    const before = worktreeTree();
    writeFileSync(join(repo, 'a.txt'), 'changed', 'utf8');
    expect(worktreeTree()).not.toBe(before);
  });

  test('没提交的新文件也算进去：检查本来就会查到它', () => {
    const before = worktreeTree();
    writeFileSync(join(repo, 'b.txt'), 'new', 'utf8');
    expect(worktreeTree()).not.toBe(before);
  });

  test('不碰调用方自己的暂存区', () => {
    writeFileSync(join(repo, 'b.txt'), 'new', 'utf8');
    worktreeTree();
    expect(git('status', '--porcelain')).toBe('?? b.txt');
  });
});

describe('凭据对不对得上', () => {
  test('同一棵树、同一套门禁：认', () => {
    const receipt = writeReceipt({ scope: 'merge', isFull: true });
    expect(readReceipt({ tree: receipt.tree, scope: 'merge' })?.tree).toBe(receipt.tree);
  });

  test('树变了：不认', () => {
    writeReceipt({ scope: 'merge', isFull: true });
    writeFileSync(join(repo, 'a.txt'), 'changed', 'utf8');
    expect(readReceipt({ tree: worktreeTree(), scope: 'merge' })).toBeUndefined();
  });

  test('换了一套门禁：不认', () => {
    const receipt = writeReceipt({ scope: 'merge', isFull: true });
    expect(readReceipt({ tree: receipt.tree, scope: 'all' })).toBeUndefined();
  });

  test('凭据写明这一轮是全量还是按改动挑着跑的（需求 0098）', () => {
    const receipt = writeReceipt({ scope: 'merge', isFull: false });
    expect(readReceipt({ tree: receipt.tree, scope: 'merge' })?.isFull).toBe(false);
  });

  test('从来没跑过：不认', () => {
    expect(readReceipt({ tree: worktreeTree(), scope: 'merge' })).toBeUndefined();
  });
});
