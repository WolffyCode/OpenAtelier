import { execFileSync, spawnSync } from 'node:child_process';

function runGit(args: readonly string[]): string[] {
  const output = execFileSync('git', args, { encoding: 'utf8' });
  return output.split('\n').filter((line) => line.length > 0);
}

/** 仓库里的全部文件：已跟踪的，加上还没提交、也没被忽略的新文件；路径相对仓库根。 */
export function listRepositoryFiles(): string[] {
  return runGit(['ls-files', '--cached', '--others', '--exclude-standard']);
}

/** 暂存区里改动的文件（不含删除）。 */
export function listStagedFiles(): string[] {
  return runGit(['diff', '--cached', '--name-only', '--diff-filter=d']);
}

/** 当前分支名；处在分离的提交上时是空字符串。 */
export function currentBranch(): string {
  return runGit(['branch', '--show-current'])[0] ?? '';
}

/** 两个提交之间改动的文件，range 写成 `base...head`，按合并基点比较。 */
export function listChangedFiles(range: string): string[] {
  return runGit(['diff', '--name-only', range]);
}

/** range 里每个非合并提交的标题行。 */
export function listCommitSubjects(range: string): string[] {
  return runGit(['log', '--no-merges', '--format=%s', range]);
}

/** 正在进行的合并要合进来的分支名；没有合并在进行、或者合进来的不是本地分支时返回 undefined。 */
export function mergingBranch(): string | undefined {
  const hasMergeHead = spawnSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).status === 0;
  if (!hasMergeHead) {
    return undefined;
  }
  const name = runGit([
    'name-rev',
    '--name-only',
    '--no-undefined',
    '--refs=refs/heads/*',
    'MERGE_HEAD',
  ])[0];
  return name?.replace(/^refs\/heads\//, '');
}
