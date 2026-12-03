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

/**
 * 正在执行的 git merge 要合进来的引用；不在合并中、或者一次合多个引用时返回 undefined。
 * pre-merge-commit 钩子运行时 Git 还没写 MERGE_HEAD，只能从它传给钩子的 GIT_REFLOG_ACTION（`merge <引用>`）里拿。
 */
export function mergingRef(): string | undefined {
  const [command, ...refs] = (process.env.GIT_REFLOG_ACTION ?? '').split(' ');
  const isSingleMerge = command === 'merge' && refs.length === 1;
  return isSingleMerge ? refs[0] : undefined;
}

/** 把引用还原成分支名：本地分支原样返回，远端分支（如 `origin/feat/x`）去掉远端名。 */
export function branchNameOfRef(ref: string): string {
  const isLocalBranch =
    spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/heads/${ref}`]).status === 0;
  if (isLocalBranch) {
    return ref;
  }
  return ref.split('/').slice(1).join('/');
}
