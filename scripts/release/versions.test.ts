import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  alphaWithFeatureAndFix,
  commit,
  git,
  mergeBranch,
  mergeInto,
  newDirectory,
  newRepository,
  removeTemporaryRepositories,
} from './testing/git-history.ts';
import {
  APP_RELEASE_UNIT,
  appVersionOf,
  buildCommitOf,
  computeVersion,
  isInUnit,
  versionCommitOf,
} from './versions.ts';

afterEach(removeTemporaryRepositories);

describe('软件的路径规则', () => {
  // 一个大版本里不改：改了老提交重算出来的号就变了。真要改，同一个合并提交上打新的 major/app@<n+1>，再改这里
  test('钉住当前这一份', () => {
    expect(APP_RELEASE_UNIT).toEqual({
      majorTagPrefix: 'major/app@',
      rules: {
        include: [
          'apps/**',
          'packages/**',
          'plugins/**',
          'vendor/**',
          'scripts/release/**',
          'package.json',
          'pnpm-lock.yaml',
          'pnpm-workspace.yaml',
          'tsconfig*.json',
        ],
        exclude: [
          '**/*.test.*',
          '**/*.spec.*',
          '**/e2e/**',
          '**/testing/**',
          '**/testing.ts',
          '**/testing.tsx',
          'tests/**',
          'docs/**',
          '**/README.md',
        ],
      },
    });
  });

  test.each([
    ['apps/host/src/main.ts', true],
    ['plugins/engine/src/host/index.ts', true],
    ['scripts/release/versions.ts', true],
    ['tsconfig.core.json', true],
    ['pnpm-lock.yaml', true],
    ['apps/host/src/main.test.ts', false],
    ['plugins/agents/e2e/tree.spec.ts', false],
    ['packages/testkit/src/testing/fake.ts', false],
    ['packages/sdk/src/testing.ts', false],
    ['docs/releasing.md', false],
    ['packages/ui/README.md', false],
    ['scripts/check.ts', false],
    ['tests/e2e/canvas.spec.ts', false],
  ])('%s 算不算软件：%s', (file, expected) => {
    expect(isInUnit(file, APP_RELEASE_UNIT.rules)).toBe(expected);
  });
});

describe('按历史算版本号', () => {
  test('还没有大版本标签时是 0.0.0，没有变更记录', () => {
    const repository = newRepository();
    const head = commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
    expect(computeVersion(repository, head, APP_RELEASE_UNIT)).toEqual({
      core: '0.0.0',
      majorTag: null,
      changes: [],
    });
  });

  test('起点之后：开发需求涨第二位、别的涨第三位，不改软件的不涨，分支上的中间提交不算', () => {
    const repository = newRepository();
    commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
    git(repository, 'tag', 'major/app@0');
    const fix = mergeBranch(repository, 'fix: 卡窄时先截次要的', ['packages/ui/src/a.ts']);
    mergeBranch(repository, 'docs: 只改文档', ['docs/a.md']);
    mergeBranch(repository, 'test: 只补测试', ['apps/host/src/main.test.ts']);
    const feature = mergeBranch(repository, 'feat: 浮岛上的更新入口（0227）', [
      'packages/workbench/src/b.ts',
    ]);
    const chore = commit(repository, 'chore(deps): 升级依赖', ['pnpm-lock.yaml']);
    const computed = computeVersion(repository, chore, APP_RELEASE_UNIT);
    expect(computed).toEqual({
      core: '0.1.1',
      majorTag: 'major/app@0',
      changes: [
        { version: '0.1.1', title: 'chore(deps): 升级依赖', commit: chore.slice(0, 8) },
        { version: '0.1.0', title: 'feat: 浮岛上的更新入口（0227）', commit: feature.slice(0, 8) },
        { version: '0.0.1', title: 'fix: 卡窄时先截次要的', commit: fix.slice(0, 8) },
      ],
    });
  });

  test('打了新的大版本标签就从 n.0.0 重新算，只看最新的那个', () => {
    const repository = newRepository();
    commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
    git(repository, 'tag', 'major/app@0');
    mergeBranch(repository, 'feat: 第一版', ['apps/host/src/a.ts']);
    git(repository, 'tag', 'major/app@1');
    const head = mergeBranch(repository, 'fix: 修一处', ['apps/host/src/b.ts']);
    const computed = computeVersion(repository, head, APP_RELEASE_UNIT);
    expect(computed.core).toBe('1.0.1');
    expect(computed.majorTag).toBe('major/app@1');
    expect(computed.changes.map((change) => change.title)).toEqual(['fix: 修一处']);
  });

  test('同一个提交算几次都一样，跟后来又合了什么无关', () => {
    const repository = newRepository();
    commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
    git(repository, 'tag', 'major/app@0');
    const first = mergeBranch(repository, 'fix: 第一处', ['apps/host/src/a.ts']);
    const before = computeVersion(repository, first, APP_RELEASE_UNIT);
    mergeBranch(repository, 'feat: 后来的', ['apps/host/src/b.ts']);
    expect(computeVersion(repository, first, APP_RELEASE_UNIT)).toEqual(before);
  });
});

describe('开发版和本机构建的版本号', () => {
  test('alpha 带提交号', () => {
    const repository = newRepository();
    const head = commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
    git(repository, 'tag', 'major/app@0');
    mergeBranch(repository, 'fix: 一处', ['apps/host/src/a.ts']);
    const merged = git(repository, 'rev-parse', 'HEAD');
    expect(head).not.toBe(merged);
    expect(appVersionOf(repository)).toBe(`0.0.1-alpha+${merged.slice(0, 8)}`);
  });

  test('beta 分支上不带提交号：发布出去的版本号就是 tag 里那个', () => {
    const repository = newRepository();
    commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
    git(repository, 'tag', 'major/app@0');
    git(repository, 'switch', '--quiet', '-c', 'beta');
    expect(appVersionOf(repository)).toBe('0.0.0-beta');
  });
});

describe('beta、release 按合进来的 alpha 提交算', () => {
  test('alpha 合了开发需求和修复以后不快进合进 beta：是 0.1.1-beta，变更是 alpha 上那两条', () => {
    const repository = newRepository();
    const released = alphaWithFeatureAndFix(repository);
    mergeInto(repository, 'beta', 'alpha');
    expect(versionCommitOf(repository)).toBe(released);
    expect(appVersionOf(repository)).toBe('0.1.1-beta');
    // 构建算的提交也是合进来的那个 alpha 提交，不是 beta 上的合并提交：跟 tag、变更记录说的是同一个
    expect(buildCommitOf(repository)).toBe(released.slice(0, 8));
    expect(git(repository, 'rev-parse', 'HEAD')).not.toBe(released);
    const titles = computeVersion(
      repository,
      versionCommitOf(repository),
      APP_RELEASE_UNIT,
    ).changes.map((change) => change.title);
    expect(titles).toEqual(['fix: 修一处', 'feat: 加一个功能']);
  });

  test('第一次 beta：起点标签打在要发的 alpha 提交上，不快进合进 beta，是 0.0.0-beta、没有变更', () => {
    const repository = newRepository();
    commit(repository, 'chore: 很早以前', ['apps/host/src/old.ts']);
    git(repository, 'branch', 'beta');
    mergeBranch(repository, 'feat: 第一次发版前做的', ['apps/host/src/main.ts']);
    git(repository, 'tag', 'major/app@0');
    mergeInto(repository, 'beta', 'alpha');
    expect(appVersionOf(repository)).toBe('0.0.0-beta');
    expect(
      computeVersion(repository, versionCommitOf(repository), APP_RELEASE_UNIT).changes,
    ).toEqual([]);
  });

  test('合进 beta 以后 alpha 又合了别的，beta 上的号不变', () => {
    const repository = newRepository();
    alphaWithFeatureAndFix(repository);
    mergeInto(repository, 'beta', 'alpha');
    git(repository, 'switch', '--quiet', 'alpha');
    mergeBranch(repository, 'feat: 后来的', ['apps/host/src/later.ts']);
    git(repository, 'switch', '--quiet', 'beta');
    expect(appVersionOf(repository)).toBe('0.1.1-beta');
  });

  test('beta 不快进合进 release：跟那一版 beta 同一个号', () => {
    const repository = newRepository();
    alphaWithFeatureAndFix(repository);
    git(repository, 'branch', 'release', 'major/app@0');
    mergeInto(repository, 'beta', 'alpha');
    mergeInto(repository, 'release', 'beta');
    expect(appVersionOf(repository)).toBe('0.1.1-release');
  });

  test('CI 里只有 origin/alpha 也能算', () => {
    const repository = newRepository();
    alphaWithFeatureAndFix(repository);
    mergeInto(repository, 'beta', 'alpha');
    const clone = join(newDirectory(), 'clone');
    git(repository, 'clone', '--quiet', '--branch', 'beta', repository, clone);
    expect(git(clone, 'branch', '--list', 'alpha')).toBe('');
    expect(appVersionOf(clone)).toBe('0.1.1-beta');
  });

  test('本地没有 alpha 分支的历史就报错，不瞎算', () => {
    const repository = newRepository();
    alphaWithFeatureAndFix(repository);
    mergeInto(repository, 'beta', 'alpha');
    const clone = join(newDirectory(), 'clone');
    git(repository, 'clone', '--quiet', '--single-branch', '--branch', 'beta', repository, clone);
    expect(() => appVersionOf(clone)).toThrow('要有 alpha 分支的历史');
  });

  test('浅克隆就报错，不算出一个偏小的号', () => {
    const repository = newRepository();
    alphaWithFeatureAndFix(repository);
    const clone = join(newDirectory(), 'clone');
    git(repository, 'clone', '--quiet', '--depth', '1', `file://${repository}`, clone);
    expect(() => appVersionOf(clone)).toThrow('浅克隆');
  });
});
