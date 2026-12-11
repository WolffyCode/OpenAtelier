import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readReceipt, worktreeTree, writeReceipt } from './check-receipt.ts';
import { GIT_LOCATION_VARIABLES } from './git-environment.ts';
import { BASE_OVERRIDE_ENV, changeBase } from './git.ts';

// 凭据记的是「被检查的那棵树」，所以这些用例都在临时仓库里改文件、看指纹变不变
let repo = '';
let previousCwd = '';
let previousCache: string | undefined;
let previousLocations: Record<string, string | undefined> = {};

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
}

function headCommit(): string {
  return git('rev-parse', 'HEAD');
}

beforeEach(() => {
  // worktreeTree 按本进程的环境起 git：钩子里带进来的真实仓库位置要先拿掉，它才认临时仓库
  previousLocations = Object.fromEntries(
    GIT_LOCATION_VARIABLES.map((name) => [name, process.env[name]]),
  );
  GIT_LOCATION_VARIABLES.forEach((name) => Reflect.deleteProperty(process.env, name));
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
  Object.entries(previousLocations).forEach(([name, value]) => {
    if (value !== undefined) {
      process.env[name] = value;
    }
  });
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
    const receipt = writeReceipt({ scope: 'merge', isFull: true, base: headCommit() });
    expect(readReceipt({ tree: receipt.tree, scope: 'merge' })?.tree).toBe(receipt.tree);
  });

  test('树变了：不认', () => {
    writeReceipt({ scope: 'merge', isFull: true, base: headCommit() });
    writeFileSync(join(repo, 'a.txt'), 'changed', 'utf8');
    expect(readReceipt({ tree: worktreeTree(), scope: 'merge' })).toBeUndefined();
  });

  test('换了一套门禁：不认', () => {
    const receipt = writeReceipt({ scope: 'merge', isFull: true, base: headCommit() });
    expect(readReceipt({ tree: receipt.tree, scope: 'all' })).toBeUndefined();
  });

  test('凭据写明这一轮是全量还是按改动挑着跑的（需求 0098）', () => {
    const receipt = writeReceipt({ scope: 'merge', isFull: false, base: headCommit() });
    expect(readReceipt({ tree: receipt.tree, scope: 'merge' })?.isFull).toBe(false);
  });

  test('从来没跑过：不认', () => {
    expect(readReceipt({ tree: worktreeTree(), scope: 'merge' })).toBeUndefined();
  });
});

function commit(file: string): void {
  writeFileSync(join(repo, file), file, 'utf8');
  git('add', '-A');
  git('commit', '-qm', `chore: 加 ${file}`);
}

// 合并钩子里：git 还没生成合并提交，工作树是合并结果，GIT_REFLOG_ACTION 写着正在合的引用
function startMerge(ref: string): void {
  git('merge', '-q', '--no-ff', '--no-commit', ref);
  process.env.GIT_REFLOG_ACTION = `merge ${ref}`;
}

function finishMerge(title: string): void {
  git('commit', '-qm', title);
  Reflect.deleteProperty(process.env, 'GIT_REFLOG_ACTION');
}

/** 照门禁的规矩：挑着跑的，记下当时的树和基点。 */
function rememberPartial(): void {
  writeReceipt({ scope: 'merge', isFull: false, base: changeBase() });
}

function reusable() {
  return readReceipt({ tree: worktreeTree(), scope: 'merge', base: changeBase() });
}

describe('挑着跑的凭据只给跟同一个提交比的那一次沿用（需求 0236）', () => {
  let previousAction: string | undefined;
  let previousOverride: string | undefined;

  beforeEach(() => {
    previousAction = process.env.GIT_REFLOG_ACTION;
    previousOverride = process.env[BASE_OVERRIDE_ENV];
    Reflect.deleteProperty(process.env, 'GIT_REFLOG_ACTION');
    Reflect.deleteProperty(process.env, BASE_OVERRIDE_ENV);
    git('branch', '-M', 'alpha');
    git('switch', '-qc', 'next/plugin-skeleton');
    commit('packages-sdk.txt');
    git('switch', '-q', 'alpha');
    commit('docs.txt');
    git('switch', '-q', 'next/plugin-skeleton');
  });

  afterEach(() => {
    for (const [name, value] of [
      ['GIT_REFLOG_ACTION', previousAction],
      [BASE_OVERRIDE_ENV, previousOverride],
    ] as const) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
  });

  test('同步 alpha 那次的凭据不给合回 alpha 用；在集成分支尖上跟 alpha 比的那张才给', () => {
    startMerge('alpha');
    const syncBase = changeBase();
    rememberPartial();
    finishMerge('chore: 集成分支同步 alpha');
    // 合回 alpha 前在集成分支尖上跑：树跟同步那次一样，但改跟 alpha 比，同步那张不沿用
    expect(changeBase()).toBe(git('rev-parse', 'alpha'));
    expect(reusable()).toBeUndefined();
    rememberPartial();
    git('switch', '-q', 'alpha');
    startMerge('next/plugin-skeleton');
    const receipt = reusable();
    expect(receipt?.base).toBe(git('rev-parse', 'alpha'));
    expect(receipt?.base).not.toBe(syncBase);
  });

  test('只有同步那张时，合回 alpha 的钩子不沿用它', () => {
    startMerge('alpha');
    rememberPartial();
    finishMerge('chore: 集成分支同步 alpha');
    git('switch', '-q', 'alpha');
    startMerge('next/plugin-skeleton');
    expect(reusable()).toBeUndefined();
  });

  test('手动 --base 指了个很近的基准记的凭据，合回 alpha 的钩子不沿用', () => {
    git('merge', '-q', '--no-ff', '-m', 'chore: 集成分支同步 alpha', 'alpha');
    process.env[BASE_OVERRIDE_ENV] = 'next/plugin-skeleton';
    rememberPartial();
    Reflect.deleteProperty(process.env, BASE_OVERRIDE_ENV);
    git('switch', '-q', 'alpha');
    startMerge('next/plugin-skeleton');
    expect(reusable()).toBeUndefined();
  });

  test('全量的凭据不看基点', () => {
    git('merge', '-q', '--no-ff', '-m', 'chore: 集成分支同步 alpha', 'alpha');
    writeReceipt({ scope: 'merge', isFull: true, base: headCommit() });
    git('switch', '-q', 'alpha');
    startMerge('next/plugin-skeleton');
    expect(reusable()?.isFull).toBe(true);
  });
});
