import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { stringify } from 'yaml';
import { pluginReleaseUnitOf } from '../plugins/plugin-units.ts';
import { git, newRepository, removeTemporaryRepositories } from './testing/git-history.ts';
import { computeVersion } from './versions.ts';

afterEach(removeTemporaryRepositories);

const UNIT = pluginReleaseUnitOf({ root: 'plugins/demo-card', id: 'openatelier.demo-card' });

/** 锁文件里会变的几处：演示卡的直接依赖、它的间接依赖、别的插件的依赖、根上的 vite 和别的工具。 */
interface LockVersions {
  readonly leftPad: string;
  readonly padCore: string;
  readonly chatOnly: string;
  readonly vite: string;
  readonly oxlint: string;
}

const BASE: LockVersions = {
  leftPad: '1.0.0',
  padCore: '2.0.0',
  chatOnly: '3.0.0',
  vite: '8.4.1',
  oxlint: '1.96.0',
};

function lockfileOf(versions: LockVersions): string {
  return stringify({
    lockfileVersion: '9.0',
    importers: {
      '.': {
        devDependencies: {
          vite: { specifier: '^8.4.1', version: versions.vite },
          oxlint: { specifier: '^1.96.0', version: versions.oxlint },
        },
      },
      'plugins/demo-card': {
        dependencies: {
          '@openatelier/sdk': { specifier: 'workspace:*', version: 'link:../../packages/sdk' },
          'left-pad': { specifier: '^1.0.0', version: versions.leftPad },
        },
      },
      'plugins/chat': {
        dependencies: { 'chat-only': { specifier: '^3.0.0', version: versions.chatOnly } },
      },
    },
    snapshots: {
      [`left-pad@${versions.leftPad}`]: { dependencies: { 'pad-core': versions.padCore } },
      [`pad-core@${versions.padCore}`]: {},
      [`chat-only@${versions.chatOnly}`]: {},
      [`vite@${versions.vite}`]: { dependencies: { rolldown: '1.0.0' } },
      'rolldown@1.0.0': {},
      [`oxlint@${versions.oxlint}`]: {},
    },
  });
}

function commitFiles(
  repository: string,
  title: string,
  files: Readonly<Record<string, string>>,
): string {
  for (const [file, content] of Object.entries(files)) {
    const path = join(repository, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  git(repository, 'add', '--all');
  git(repository, 'commit', '--quiet', '-m', title);
  return git(repository, 'rev-parse', 'HEAD');
}

function startedRepository(): string {
  const repository = newRepository();
  commitFiles(repository, 'chore: 搭骨架', {
    'plugins/demo-card/plugin.json': '{}',
    'pnpm-lock.yaml': lockfileOf(BASE),
  });
  git(repository, 'tag', 'major/openatelier.demo-card@0');
  return repository;
}

function versionAfterLockChange(change: Partial<LockVersions>): string {
  const repository = startedRepository();
  const head = commitFiles(repository, 'chore(deps): 升级依赖', {
    'pnpm-lock.yaml': lockfileOf({ ...BASE, ...change }),
  });
  return computeVersion(repository, head, UNIT).core;
}

describe('只改锁文件时插件的版本号（需求 0247，设计第 8.5 节）', () => {
  test.each([
    ['直接依赖换了版本', { leftPad: '1.1.0' }],
    ['打进包的间接依赖换了版本', { padCore: '2.0.1' }],
    ['构建工具 vite 换了版本', { vite: '8.5.0' }],
  ])('%s：涨号', (_, change) => {
    expect(versionAfterLockChange(change)).toBe('0.0.1');
  });

  test.each([
    ['别的插件的依赖换了版本', { chatOnly: '3.1.0' }],
    ['根上别的工具换了版本', { oxlint: '1.97.0' }],
  ])('%s：不涨', (_, change) => {
    expect(versionAfterLockChange(change)).toBe('0.0.0');
  });

  test('锁文件只是重新排了版、内容一样：不涨', () => {
    const repository = startedRepository();
    const head = commitFiles(repository, 'chore: 重新生成锁文件', {
      'pnpm-lock.yaml': `${lockfileOf(BASE)}\n`,
    });
    expect(computeVersion(repository, head, UNIT).core).toBe('0.0.0');
  });

  test('第一次加进锁文件也算改到', () => {
    const repository = newRepository();
    commitFiles(repository, 'chore: 搭骨架', { 'plugins/demo-card/plugin.json': '{}' });
    git(repository, 'tag', 'major/openatelier.demo-card@0');
    const head = commitFiles(repository, 'feat: 用 left-pad', {
      'pnpm-lock.yaml': lockfileOf(BASE),
    });
    expect(computeVersion(repository, head, UNIT).changes).toEqual([
      { version: '0.1.0', title: 'feat: 用 left-pad', commit: head.slice(0, 8) },
    ]);
  });
});
