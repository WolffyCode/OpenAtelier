/**
 * `pnpm check:after-merge`：合并后检查不在当前目录跑（需求 0099）。在主检出旁边的 `OpenAtelier-after-merge` worktree 里
 * 检出当前提交、装依赖，再在那里跑 `scripts/check.ts --after-merge`；主检出马上空出来，下一份可以接着合。
 * 两次合并后检查同时要跑时排队；结果照旧写进本机缓存，用 `pnpm check:last` 看。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describeQueue, holdMachineLock } from './lib/machine-lock.ts';

const AFTER_MERGE_WORKTREE = 'OpenAtelier-after-merge';
const AFTER_MERGE_LOCK_PATH = join(tmpdir(), 'openatelier-after-merge.lock');
const SHORT_COMMIT = 8;
const FAILED = 1;

function git(args: readonly string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** 合并后检查的 worktree 检出这个提交：没有就建，有就切过去（它只给合并后检查用，里面没有要留的改动）。 */
function checkOut(worktree: string, repo: string, commit: string): void {
  if (existsSync(worktree)) {
    git(['checkout', '-q', '--force', '--detach', commit], worktree);
    return;
  }
  git(['worktree', 'add', '-q', '--detach', worktree, commit], repo);
}

function run(command: string, args: readonly string[], cwd: string): number {
  return spawnSync(command, args, { cwd, stdio: 'inherit' }).status ?? FAILED;
}

const repo = git(['rev-parse', '--show-toplevel'], process.cwd());
const commit = git(['rev-parse', 'HEAD'], repo);
const branch = git(['branch', '--show-current'], repo);
const worktree = join(dirname(repo), AFTER_MERGE_WORKTREE);
const release = await holdMachineLock({
  label: `pnpm check:after-merge（${branch} ${commit.slice(0, SHORT_COMMIT)}）`,
  lockPath: AFTER_MERGE_LOCK_PATH,
  onWait: (queue) => console.log(describeQueue(queue)),
});
let exitCode = FAILED;
try {
  checkOut(worktree, repo, commit);
  console.log(
    `合并后检查在 ${worktree} 里跑（${commit.slice(0, SHORT_COMMIT)}），当前目录可以接着用。`,
  );
  const installCode = run(
    'pnpm',
    ['install', '--frozen-lockfile', '--prefer-offline', '--silent'],
    worktree,
  );
  exitCode =
    installCode === 0
      ? run('node', ['scripts/check.ts', '--after-merge', '--branch', branch], worktree)
      : installCode;
} finally {
  release();
}
process.exit(exitCode);
