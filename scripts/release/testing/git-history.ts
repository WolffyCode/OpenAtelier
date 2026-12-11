/**
 * 发版脚本的测试搭假的 git 历史用（需求 0182、0184）：照仓库的做法在 alpha 上合需求分支、把 alpha 合进 beta。
 * 建在系统临时目录里，测试完用 `removeTemporaryRepositories` 收掉。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { environmentWithout, GIT_LOCATION_VARIABLES } from '../../lib/git-environment.ts';

const repositories: string[] = [];

/** 收掉这一轮建的临时仓库和目录（放在 afterEach 里）。只是测试的临时目录，不进废纸篓。 */
export function removeTemporaryRepositories(): void {
  for (const repository of repositories.splice(0)) {
    rmSync(repository, { recursive: true, force: true });
  }
}

export function git(repository: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repository, ...args], {
    encoding: 'utf8',
    env: environmentWithout(GIT_LOCATION_VARIABLES),
  }).trim();
}

export function newRepository(): string {
  const repository = mkdtempSync(join(tmpdir(), 'openatelier-versions 中文-'));
  repositories.push(repository);
  git(repository, 'init', '--quiet', '--initial-branch=alpha');
  git(repository, 'config', 'user.name', 'test');
  git(repository, 'config', 'user.email', 'test@example.invalid');
  git(repository, 'config', 'commit.gpgsign', 'false');
  return repository;
}

export function commit(repository: string, title: string, files: readonly string[]): string {
  for (const file of files) {
    const path = join(repository, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${title}\n${String(Math.random())}\n`);
  }
  git(repository, 'add', '--all');
  git(repository, 'commit', '--quiet', '--allow-empty', '-m', title);
  return git(repository, 'rev-parse', 'HEAD');
}

/** 提交时把文件写成给定的内容（`commit` 写的是随机文本），返回提交号。 */
export function commitContents(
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

export function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-versions 中文-'));
  repositories.push(directory);
  return directory;
}

/** 照发版的做法：把 alpha 现在这个提交不快进地合进 `branch`（beta，或者把 beta 合进 release）。 */
export function mergeInto(repository: string, branch: string, from: string): string {
  git(repository, 'switch', '--quiet', branch);
  git(repository, 'merge', '--quiet', '--no-ff', '-m', `chore: 把 ${from} 合进 ${branch}`, from);
  return git(repository, 'rev-parse', 'HEAD');
}

/**
 * alpha 上：搭骨架、在骨架上打起点标签，beta 从起点分出去；之后 alpha 合了一个开发需求和一个修复。
 * 返回合完修复那个 alpha 提交。
 */
export function alphaWithFeatureAndFix(repository: string): string {
  commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
  git(repository, 'tag', 'major/app@0');
  git(repository, 'branch', 'beta');
  mergeBranch(repository, 'feat: 加一个功能', ['apps/host/src/feature.ts']);
  return mergeBranch(repository, 'fix: 修一处', ['apps/host/src/fix.ts']);
}

/** 照仓库的做法：在分支上提交，再用不快进的合并合回 alpha，合并标题是需求的标题。 */
export function mergeBranch(repository: string, title: string, files: readonly string[]): string {
  git(repository, 'switch', '--quiet', '-c', 'work');
  commit(repository, 'chore: 分支上的中间提交', files);
  git(repository, 'switch', '--quiet', 'alpha');
  git(repository, 'merge', '--quiet', '--no-ff', '-m', title, 'work');
  git(repository, 'branch', '--quiet', '-D', 'work');
  return git(repository, 'rev-parse', 'HEAD');
}
