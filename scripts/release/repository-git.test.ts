import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { GIT_LOCATION_VARIABLES } from '../lib/git-environment.ts';
import { git, gitSucceeds } from './repository-git.ts';
import { closeFakeGitHubs, fakeReleaseStore } from './testing/fake-release-store.ts';
import { commit, newRepository, removeTemporaryRepositories } from './testing/git-history.ts';

// 合并钩子里 Git 给子进程带着真实仓库的位置（GIT_DIR、GIT_WORK_TREE……），比 -C 优先。这里拿一个「外面的仓库」顶替真实仓库，
// 照钩子的样子把这几个变量指向它，再照发版测试的用法在临时仓库里起 git：外面的仓库一点都不能变
let outside = '';
let previousLocations: Record<string, string | undefined> = {};

function outsideGit(...args: string[]): string {
  return execFileSync('git', ['--git-dir', join(outside, '.git'), ...args], {
    encoding: 'utf8',
  }).trim();
}

beforeEach(() => {
  previousLocations = Object.fromEntries(
    GIT_LOCATION_VARIABLES.map((name) => [name, process.env[name]]),
  );
  outside = mkdtempSync(join(tmpdir(), 'openatelier-outside 中文-'));
  const outsideEnvironment = {
    ...process.env,
    GIT_DIR: join(outside, '.git'),
    GIT_WORK_TREE: outside,
  };
  execFileSync('git', ['init', '--quiet', '--initial-branch=alpha', outside], {
    env: outsideEnvironment,
  });
  execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', 'chore: 起个头'], {
    env: {
      ...outsideEnvironment,
      GIT_AUTHOR_NAME: 'a',
      GIT_AUTHOR_EMAIL: 'a@example.invalid',
      GIT_COMMITTER_NAME: 'a',
      GIT_COMMITTER_EMAIL: 'a@example.invalid',
    },
  });
  execFileSync('git', ['worktree', 'add', '--quiet', '--detach', join(outside, 'wt 中文')], {
    env: outsideEnvironment,
  });
  // 事故出在 linked worktree：钩子只带 GIT_DIR（指向 .git/worktrees/<名>）和 GIT_INDEX_FILE，不带 GIT_WORK_TREE
  const worktreeGitDir = join(outside, '.git', 'worktrees', 'wt 中文');
  process.env.GIT_DIR = worktreeGitDir;
  process.env.GIT_INDEX_FILE = join(worktreeGitDir, 'index');
});

afterEach(async () => {
  await closeFakeGitHubs();
  for (const [name, value] of Object.entries(previousLocations)) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, name);
    } else {
      process.env[name] = value;
    }
  }
  removeTemporaryRepositories();
  rmSync(outside, { recursive: true, force: true });
});

test('钩子的环境变量下，发版测试搭的临时仓库和发版脚本的 git 都只动临时仓库', () => {
  const repository = newRepository();
  const head = commit(repository, 'feat: 一个功能', ['a.txt']);
  git(repository, ['tag', 'app-v0.1.0-beta', head]);
  expect(gitSucceeds(repository, ['rev-parse', '--verify', 'app-v0.1.0-beta'])).toBe(true);

  // 外面的仓库只有起头的那一个提交
  expect(outsideGit('rev-list', '--all').split('\n')).toHaveLength(1);
  expect(outsideGit('tag', '--list')).toBe('');
  expect(outsideGit('config', '--local', '--list')).not.toContain('user.name');
  expect(outsideGit('config', '--local', '--get', 'core.bare')).toBe('false');
});

test('钩子的环境变量下，假 GitHub 打、删附注 tag 也只动给它的临时仓库', async () => {
  const repository = newRepository();
  const head = commit(repository, 'feat: 一个功能', ['a.txt']);
  const store = await fakeReleaseStore({ tagRepository: repository });
  await store.createAnnotatedTag({
    name: 'withdrawn/app-v0.1.0-beta',
    targetCommit: head,
    message: '撤回',
    at: '2026-12-12T09:00:00Z',
  });
  expect(gitSucceeds(repository, ['rev-parse', '--verify', 'withdrawn/app-v0.1.0-beta'])).toBe(
    true,
  );
  expect(outsideGit('tag', '--list')).toBe('');
  await store.removeTag('withdrawn/app-v0.1.0-beta');
  expect(gitSucceeds(repository, ['rev-parse', '--verify', 'withdrawn/app-v0.1.0-beta'])).toBe(
    false,
  );
  expect(outsideGit('tag', '--list')).toBe('');
});
