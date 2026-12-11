import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { BASE_OVERRIDE_ENV } from './lib/git.ts';
import { environmentWithout, GIT_LOCATION_VARIABLES } from './lib/git-test-environment.ts';

// 在临时仓库里跑真的 check-branch.ts，看集成分支 next/* 上的几种情形（需求 0236）
const CLI = fileURLToPath(new URL('./check-branch.ts', import.meta.url));
// 合并钩子里还会带着正在合的引用，用例自己给；比较基准也由用例自己给
const CHILD_ENVIRONMENT = environmentWithout([
  ...GIT_LOCATION_VARIABLES,
  'GIT_REFLOG_ACTION',
  BASE_OVERRIDE_ENV,
]);

function repository(): string {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-branch 中文-'));
  onTestFinished(() => temporary.remove());
  const repo = temporary.path;
  git(repo, 'init', '-q', '-b', 'alpha');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', '测试');
  commit(repo, 'README.md', 'chore: 起个头');
  return repo;
}

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, env: CHILD_ENVIRONMENT, encoding: 'utf8' }).trim();
}

function commit(repo: string, file: string, message: string): void {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), message, 'utf8');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', message);
}

function checkBranch(repo: string, environment: Record<string, string> = {}) {
  return spawnSync(process.execPath, [CLI], {
    cwd: repo,
    env: { ...CHILD_ENVIRONMENT, ...environment },
    encoding: 'utf8',
  });
}

/** alpha 上拉出集成分支，集成分支上已经合进一份改了 packages/sdk 的需求。 */
function repositoryWithIntegrationBranch(): string {
  const repo = repository();
  git(repo, 'switch', '-qc', 'next/plugin-skeleton');
  commit(repo, 'packages/sdk/src/api.ts', 'feat: 别人的需求改了 sdk');
  return repo;
}

test('从集成分支拉的并发单位只查自己的改动，集成分支上别人改的目录不算越界', () => {
  const repo = repositoryWithIntegrationBranch();
  git(repo, 'switch', '-qc', 'feat/plugin-demo');
  commit(repo, 'plugins/demo/src/index.ts', 'feat: 演示插件');
  const result = checkBranch(repo);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('分支 feat/plugin-demo 检查通过');
});

test('手动 --base alpha 时，集成分支上别人的改动就算进来了', () => {
  const repo = repositoryWithIntegrationBranch();
  git(repo, 'switch', '-qc', 'feat/plugin-demo');
  commit(repo, 'plugins/demo/src/index.ts', 'feat: 演示插件');
  const result = spawnSync(process.execPath, [CLI, '--base', 'alpha'], {
    cwd: repo,
    env: CHILD_ENVIRONMENT,
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('超出了分支 feat/plugin-demo 的范围：packages/sdk/src/api.ts');
});

test('pnpm check --base 设的环境变量，分支约定那一项也认', () => {
  const repo = repositoryWithIntegrationBranch();
  git(repo, 'switch', '-qc', 'feat/plugin-demo');
  commit(repo, 'plugins/demo/src/index.ts', 'feat: 演示插件');
  const result = checkBranch(repo, { [BASE_OVERRIDE_ENV]: 'alpha' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('packages/sdk/src/api.ts');
});

test('往集成分支上合需求时，查合进来的需求分支', () => {
  const repo = repositoryWithIntegrationBranch();
  git(repo, 'switch', '-qc', 'feat/skeleton-a');
  commit(repo, 'packages/host-core/src/a.ts', '随手改了一下');
  git(repo, 'switch', '-q', 'next/plugin-skeleton');
  const result = checkBranch(repo, { GIT_REFLOG_ACTION: 'merge feat/skeleton-a' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('提交信息不合规范（<类型>: <描述>）：随手改了一下');
});

test('集成分支合回 alpha 时，分支名合规，它上面每个提交的信息照样查', () => {
  const repo = repositoryWithIntegrationBranch();
  git(repo, 'switch', '-q', 'alpha');
  const isClean = checkBranch(repo, { GIT_REFLOG_ACTION: 'merge next/plugin-skeleton' });
  expect(isClean.stderr).toBe('');
  expect(isClean.stdout).toContain('分支 next/plugin-skeleton 检查通过');
  git(repo, 'switch', '-q', 'next/plugin-skeleton');
  commit(repo, 'packages/sdk/src/b.ts', '没写类型');
  git(repo, 'switch', '-q', 'alpha');
  const result = checkBranch(repo, { GIT_REFLOG_ACTION: 'merge next/plugin-skeleton' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('提交信息不合规范（<类型>: <描述>）：没写类型');
});

test('alpha 同步进集成分支时不查', () => {
  const repo = repositoryWithIntegrationBranch();
  const result = checkBranch(repo, { GIT_REFLOG_ACTION: 'merge alpha' });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('不做分支检查');
});

test('从集成分支拉的需求误合进 alpha 时挡住', () => {
  const repo = repositoryWithIntegrationBranch();
  git(repo, 'switch', '-qc', 'feat/skeleton-a');
  commit(repo, 'packages/host-core/src/a.ts', 'feat: 骨架的一份');
  git(repo, 'switch', '-q', 'alpha');
  const result = checkBranch(repo, { GIT_REFLOG_ACTION: 'merge feat/skeleton-a' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    '分支 feat/skeleton-a 带着集成分支 next/plugin-skeleton 上还没合进 HEAD 的提交',
  );
});

test('--base 写错时报一句人话，不打 git 的原始栈', () => {
  const repo = repository();
  git(repo, 'switch', '-qc', 'feat/a');
  const result = spawnSync(process.execPath, [CLI, '--base', 'next/typo'], {
    cwd: repo,
    env: CHILD_ENVIRONMENT,
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr.trim()).toBe('比较基准 next/typo 不存在；用 --base <分支> 指一个');
});
