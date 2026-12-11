import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  BASE_OVERRIDE_ENV,
  branchNameOfRef,
  changeBase,
  comparisonBranch,
  integrationBranchesCarriedBy,
  mergingRef,
} from './git.ts';
import { GIT_LOCATION_VARIABLES } from './git-test-environment.ts';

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

describe('改动跟哪个分支比（需求 0236）', () => {
  // 在临时仓库里搭 alpha 和集成分支；合并钩子里跑时还会带着正在合的引用，用例自己给
  const CONTROLLED_VARIABLES = [...GIT_LOCATION_VARIABLES, 'GIT_REFLOG_ACTION', BASE_OVERRIDE_ENV];
  let repo = '';
  let previousCwd = '';
  let previousVariables: Record<string, string | undefined> = {};

  function git(...args: string[]): string {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  }

  function commit(file: string): string {
    writeFileSync(join(repo, file), file, 'utf8');
    git('add', '-A');
    git('commit', '-qm', `chore: 加 ${file}`);
    return git('rev-parse', 'HEAD');
  }

  beforeEach(() => {
    previousVariables = Object.fromEntries(
      CONTROLLED_VARIABLES.map((name) => [name, process.env[name]]),
    );
    CONTROLLED_VARIABLES.forEach((name) => Reflect.deleteProperty(process.env, name));
    previousCwd = process.cwd();
    // macOS 的临时目录经过软链接，取真实路径，免得 git 报的路径跟这里对不上
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'openatelier-base 中文-')));
    git('init', '-q', '-b', 'alpha');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', '测试');
    commit('a.txt');
    process.chdir(repo);
  });

  afterEach(() => {
    process.chdir(previousCwd);
    Object.entries(previousVariables).forEach(([name, value]) => {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    });
    rmSync(repo, { recursive: true, force: true });
  });

  test('没有集成分支时跟 alpha 比', () => {
    git('switch', '-qc', 'feat/a');
    commit('b.txt');
    expect(comparisonBranch()).toBe('alpha');
  });

  test('从集成分支拉的需求分支跟集成分支比，集成分支上别人的需求不算这次的改动', () => {
    git('switch', '-qc', 'next/skeleton');
    const integrationTip = commit('others.txt');
    git('switch', '-qc', 'feat/skeleton-a');
    commit('mine.txt');
    expect(comparisonBranch()).toBe('next/skeleton');
    expect(changeBase()).toBe(integrationTip);
  });

  test('集成分支同步过 alpha 以后，从它拉的需求分支还是跟它比', () => {
    git('switch', '-qc', 'next/skeleton');
    commit('others.txt');
    git('switch', '-q', 'alpha');
    commit('alpha-later.txt');
    git('switch', '-q', 'next/skeleton');
    git('merge', '-q', '--no-ff', '-m', 'chore: 同步 alpha', 'alpha');
    git('switch', '-qc', 'feat/skeleton-a');
    commit('mine.txt');
    expect(comparisonBranch()).toBe('next/skeleton');
  });

  test('从 alpha 拉的需求分支跟 alpha 比，旁边的集成分支走在前面也不管', () => {
    git('switch', '-qc', 'next/skeleton');
    commit('others.txt');
    git('switch', '-q', 'alpha');
    git('switch', '-qc', 'feat/gate');
    commit('mine.txt');
    expect(comparisonBranch()).toBe('alpha');
  });

  test('在集成分支自己身上、或者检出它上面的提交时跟 alpha 比，不会比出「什么都没改」', () => {
    const alphaTip = git('rev-parse', 'HEAD');
    git('switch', '-qc', 'next/skeleton');
    commit('others.txt');
    expect(comparisonBranch()).toBe('alpha');
    expect(changeBase()).toBe(alphaTip);
    git('switch', '-q', '--detach', 'next/skeleton');
    expect(comparisonBranch()).toBe('alpha');
  });

  test('往集成分支上合并时（合并钩子里）从合并前的 HEAD 算起', () => {
    git('switch', '-qc', 'next/skeleton');
    commit('others.txt');
    process.env.GIT_REFLOG_ACTION = 'merge feat/skeleton-a';
    expect(changeBase()).toBe(git('rev-parse', 'HEAD'));
  });

  test('批次分支合进了集成分支时跟 alpha 比，整批的改动都算', () => {
    const alphaTip = git('rev-parse', 'HEAD');
    git('switch', '-qc', 'next/skeleton');
    commit('others.txt');
    git('switch', '-qc', 'batch/20261210-000000', 'alpha');
    git('merge', '-q', '--no-ff', '-m', 'feat: 骨架', 'next/skeleton');
    expect(comparisonBranch()).toBe('alpha');
    expect(changeBase()).toBe(alphaTip);
  });

  test('跟 alpha 没有共同祖先的集成分支不当基准，也不让门禁挂', () => {
    git('switch', '-q', '--orphan', 'next/unrelated');
    commit('lonely.txt');
    git('switch', '-qc', 'feat/a', 'alpha');
    commit('b.txt');
    expect(comparisonBranch()).toBe('alpha');
  });

  test('比较基准不存在时报一句人话', () => {
    git('switch', '-qc', 'feat/a');
    process.env[BASE_OVERRIDE_ENV] = 'next/typo';
    expect(() => changeBase()).toThrow('比较基准 next/typo 不存在');
  });

  test('从集成分支拉的需求带着集成分支上还没进 alpha 的提交，从 alpha 拉的不带', () => {
    git('switch', '-qc', 'next/skeleton');
    commit('others.txt');
    git('switch', '-qc', 'feat/skeleton-a');
    commit('mine.txt');
    expect(integrationBranchesCarriedBy('feat/skeleton-a', 'alpha')).toEqual(['next/skeleton']);
    expect(integrationBranchesCarriedBy('feat/skeleton-a', 'next/skeleton')).toEqual([]);
    git('switch', '-qc', 'feat/gate', 'alpha');
    commit('gate.txt');
    expect(integrationBranchesCarriedBy('feat/gate', 'alpha')).toEqual([]);
  });

  test('手动指定的比较基准优先', () => {
    git('switch', '-qc', 'feat/a');
    commit('b.txt');
    process.env[BASE_OVERRIDE_ENV] = 'next/elsewhere';
    expect(comparisonBranch()).toBe('next/elsewhere');
  });
});
