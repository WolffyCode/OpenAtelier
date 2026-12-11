/**
 * 需求分支合进长期分支之前要满足的约定：分支名合规则，分支上每个提交的信息合规范，
 * 改了 vendor 源码就更新了修改记录，并发单位只改了自己的目录。
 * 在需求分支上，对比 --base 检查当前分支（不给时自动取：alpha 和本地集成分支里离得最近的那个，见 comparisonBranch）；
 * 在长期分支上执行 git merge 时（pre-merge-commit 钩子），检查正在合进来的分支——集成分支合回 alpha 时也查，
 * 它上面每个提交的信息、vendor 记录照样要合规（需求 0236）；给了 --branch 时查那个分支（攒批时用）；
 * 批次分支、合进来的是 alpha、beta、release，和其余情况不查。
 */
import { parseArgs } from 'node:util';
import {
  BRANCH_TYPES,
  findOutOfScopeChanges,
  isBatchBranch,
  isIntegrationBranch,
  isLongLivedBranch,
  isReleaseLineBranch,
  parseWorkBranch,
} from './lib/branch.ts';
import { isValidSubject } from './lib/commit-message.ts';
import {
  branchNameOfRef,
  comparisonBranch,
  currentBranch,
  listChangedFiles,
  integrationBranchesCarriedBy,
  listCommitSubjects,
  mergingRef,
  resolveCommit,
} from './lib/git.ts';
import { findUnloggedVendorChanges } from './check-vendor-manifest.ts';

/** 要查的分支：叫什么、它的尖、要合进哪里。 */
interface BranchUnderCheck {
  readonly name: string;
  readonly tip: string;
  readonly into: string;
}

function resolveBranchUnderCheck(base: string): BranchUnderCheck | undefined {
  const branch = currentBranch();
  if (branch === '' || isBatchBranch(branch)) {
    return undefined;
  }
  if (!isLongLivedBranch(branch)) {
    return { name: branch, tip: 'HEAD', into: base };
  }
  const incomingRef = mergingRef();
  if (incomingRef === undefined) {
    return undefined;
  }
  const incomingBranch = branchNameOfRef(incomingRef);
  if (isReleaseLineBranch(incomingBranch)) {
    return undefined;
  }
  return { name: incomingBranch, tip: incomingRef, into: 'HEAD' };
}

function findProblems(target: BranchUnderCheck): string[] {
  const problems: string[] = [];
  const isWorkBranch = parseWorkBranch(target.name) !== undefined;
  if (!isWorkBranch && !isIntegrationBranch(target.name)) {
    problems.push(
      `分支名 ${target.name} 不合规则：要写成 <类型>/<简述>，比如 feat/canvas-scroll；类型是 ${BRANCH_TYPES.join('、')} 之一；集成分支写成 next/<简述>`,
    );
  }
  if (isWorkBranch) {
    const carried = integrationBranchesCarriedBy(target.tip, target.into);
    problems.push(
      ...carried.map(
        (branch) =>
          `分支 ${target.name} 带着集成分支 ${branch} 上还没合进 ${target.into} 的提交：从集成分支拉的需求合回那个集成分支；还没提交过的先提交一次，或者用 --base 指定`,
      ),
    );
  }
  const invalidSubjects = listCommitSubjects(`${target.into}..${target.tip}`).filter(
    (subject) => !isValidSubject(subject),
  );
  problems.push(
    ...invalidSubjects.map((subject) => `提交信息不合规范（<类型>: <描述>）：${subject}`),
  );
  const changedFiles = listChangedFiles(`${target.into}...${target.tip}`);
  const unloggedVendorChanges = findUnloggedVendorChanges(changedFiles);
  problems.push(
    ...unloggedVendorChanges.map((path) => `改了 vendor 源码但没更新 vendor/README.md：${path}`),
  );
  const outOfScope = findOutOfScopeChanges(target.name, changedFiles);
  problems.push(...outOfScope.map((path) => `超出了分支 ${target.name} 的范围：${path}`));
  return problems;
}

const { values } = parseArgs({
  options: { base: { type: 'string' }, branch: { type: 'string' } },
});
/** 比较基准；不存在时报一句人话退出，不打 git 的原始栈。 */
function baseOrExit(): string {
  try {
    const base = values.base ?? comparisonBranch();
    resolveCommit(base);
    return base;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return process.exit(1);
  }
}

const base = baseOrExit();
// --branch：攒批时对着批次的基点逐个查要合进来的分支（scripts/merge-batch.ts）
const target =
  values.branch === undefined
    ? resolveBranchUnderCheck(base)
    : { name: values.branch, tip: values.branch, into: base };
if (target === undefined) {
  console.log(
    '当前不在需求分支上，也没有需求分支或集成分支正在合进来，不做分支检查（批次分支上的各分支在攒批时已经查过）',
  );
  process.exit(0);
}
const problems = findProblems(target);
if (problems.length > 0) {
  problems.forEach((problem) => console.error(problem));
  process.exit(1);
}
console.log(`分支 ${target.name} 检查通过`);
