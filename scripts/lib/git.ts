import { execFileSync, spawnSync } from 'node:child_process';
import { INTEGRATION_BRANCH_PREFIX, isLongLivedBranch, parseWorkBranch } from './branch.ts';

export const BASE_BRANCH = 'alpha';
/** 手动指定比较基准的环境变量：`pnpm check --base <分支>` 设上，各项子检查（比如分支约定）跟着用同一个。 */
export const BASE_OVERRIDE_ENV = 'OPENATELIER_CHECK_BASE';

/** 改动的一个文件；删掉的也算。 */
export interface ChangedFile {
  readonly path: string;
  readonly isDeleted: boolean;
}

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

/** 两个引用的合并基点；有一个不存在、或者没有共同祖先时是 undefined。 */
function findMergeBase(left: string, right: string): string | undefined {
  const result = spawnSync('git', ['merge-base', left, right], { encoding: 'utf8' });
  const shared = result.stdout.trim();
  return result.status === 0 && shared !== '' ? shared : undefined;
}

/** 比较基准跟 HEAD 的合并基点；找不到时报一句人话，不抛 git 的原始输出。 */
function mergeBaseWithHead(base: string): string {
  const shared = findMergeBase(base, 'HEAD');
  if (shared === undefined) {
    throw new Error(`比较基准 ${base} 不存在，或者跟当前提交没有共同祖先；用 --base <分支> 指一个`);
  }
  return shared;
}

/** 引用对应的提交号；引用不存在时报一句人话。 */
export function resolveCommit(ref: string): string {
  const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`比较基准 ${ref} 不存在；用 --base <分支> 指一个`);
  }
  return result.stdout.trim();
}

/** 从某个提交到工作树改了哪些文件：含没提交的改动和没被忽略的新文件。 */
export function listChangedFilesSince(base: string): string[] {
  const changed = runGit(['diff', '--name-only', base]);
  const untracked = runGit(['ls-files', '--others', '--exclude-standard']);
  return [...new Set([...changed, ...untracked])];
}

/** 从某个提交到工作树改了哪些文件、各是不是删掉了：含没提交的改动和没被忽略的新文件。 */
export function listChangesSince(base: string): ChangedFile[] {
  const deleted = new Set(runGit(['diff', '--name-only', '--diff-filter=D', base]));
  return listChangedFilesSince(base).map((path) => ({ path, isDeleted: deleted.has(path) }));
}

/** 本地的集成分支 `next/<简述>`。 */
export function listIntegrationBranches(): string[] {
  return runGit([
    'for-each-ref',
    '--format=%(refname:short)',
    `refs/heads/${INTEGRATION_BRANCH_PREFIX}`,
  ]);
}

function isAncestor(commit: string, descendant: string): boolean {
  return spawnSync('git', ['merge-base', '--is-ancestor', commit, descendant]).status === 0;
}

function commitsFromTo(from: string, to: string): number {
  return Number(runGit(['rev-list', '--count', `${from}..${to}`])[0]);
}

/**
 * 这次改动跟哪个分支比。手动给了（BASE_OVERRIDE_ENV）就用给的。在需求分支上，在 alpha 和本地的集成分支里挑跟 HEAD 的
 * 合并基点离 HEAD 最近的那个：从集成分支拉的需求分支就跟集成分支比，集成分支上别人的需求不算进这次的改动。
 * 已经包含 HEAD 的集成分支不算（需求还没提交、或者已经合进去了），这时跟 alpha 比，宁可多挑。一样近时取 alpha。
 * 其余（批次分支、分离的提交、集成分支自己）一律跟 alpha 比：批次分支合进了集成分支时，跟集成分支比会把整批骨架漏掉，
 * 过了门槛 alpha 就快进过去了；集成分支自己跟自己比则什么都不挑。
 */
export function comparisonBranch(): string {
  const override = process.env[BASE_OVERRIDE_ENV];
  if (override !== undefined && override !== '') {
    return override;
  }
  if (parseWorkBranch(currentBranch()) === undefined) {
    return BASE_BRANCH;
  }
  const integrationBases = listIntegrationBranches()
    .filter((branch) => !isAncestor('HEAD', branch))
    .map((branch) => ({ branch, shared: findMergeBase(branch, 'HEAD') }))
    // 跟 HEAD 没有共同祖先的集成分支不可能是基准，跳过，不让一个坏分支把所有门禁拖挂
    .flatMap(({ branch, shared }) => (shared === undefined ? [] : [{ branch, shared }]));
  const bases = [
    { branch: BASE_BRANCH, shared: mergeBaseWithHead(BASE_BRANCH) },
    ...integrationBases,
  ];
  const candidates = bases.map(({ branch, shared }) => ({
    branch,
    distance: commitsFromTo(shared, 'HEAD'),
  }));
  // 排序是稳定的，一样近时 alpha 排在前面
  const [closest] = candidates.toSorted((left, right) => left.distance - right.distance);
  return closest?.branch ?? BASE_BRANCH;
}

/**
 * 这次检查的改动从哪个提交算起：往长期分支上合并时（合并钩子里，工作树就是合并结果）是合并前的 HEAD；其余（需求分支、
 * 批次分支、找原因时检出的提交、没在合并的集成分支）是跟比较基准（comparisonBranch）的合并基点。
 * 都算到工作树为止，没提交的改动也算。比较基准不存在时抛错，消息是给人看的。
 */
export function changeBase(): string {
  return changeBaseWithSource().commit;
}

/** {@link changeBase} 和它取自哪里（给人看的：分支名，或者「合并前的 <长期分支>」），报错时写上好查基准对不对。 */
export function changeBaseWithSource(): { readonly commit: string; readonly from: string } {
  const branch = currentBranch();
  const isMergingIntoLongLived = isLongLivedBranch(branch) && mergingRef() !== undefined;
  if (isMergingIntoLongLived) {
    return { commit: resolveCommit('HEAD'), from: `合并前的 ${branch}` };
  }
  const comparison = comparisonBranch();
  return { commit: mergeBaseWithHead(comparison), from: comparison };
}

/** 本地和 origin 上的长期分支（alpha、集成分支 next/*）的引用短名。 */
export function listLongLivedRefs(): string[] {
  return runGit([
    'for-each-ref',
    '--format=%(refname:short)',
    `refs/heads/${BASE_BRANCH}`,
    `refs/remotes/origin/${BASE_BRANCH}`,
    `refs/heads/${INTEGRATION_BRANCH_PREFIX}`,
    `refs/remotes/origin/${INTEGRATION_BRANCH_PREFIX}`,
  ]);
}

/**
 * 合进 into 的 tip 带着哪些集成分支上、还没进 into 的提交：从集成分支拉的需求误合进 alpha 时，会把半套集成分支一起带进去。
 */
export function integrationBranchesCarriedBy(tip: string, into: string): string[] {
  return listIntegrationBranches().filter((branch) => {
    const shared = findMergeBase(branch, tip);
    return shared !== undefined && !isAncestor(shared, into);
  });
}

/** 从某个提交到工作树，一个文件的 diff。 */
export function fileDiffSince(base: string, path: string): string {
  return execFileSync('git', ['diff', base, '--', path], { encoding: 'utf8' });
}

/** 某个提交里一个文件的内容；那个提交里没有这个文件时是 undefined。 */
export function fileAt(commit: string, path: string): string | undefined {
  const result = spawnSync('git', ['show', `${commit}:${path}`], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout : undefined;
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
