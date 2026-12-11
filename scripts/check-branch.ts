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
  listCommitSubjects,
  mergingRef,
} from './lib/git.ts';
import { findUnloggedVendorChanges } from './check-vendor-manifest.ts';

interface BranchUnderCheck {
  readonly name: string;
  readonly commitRange: string;
  readonly diffRange: string;
}

function resolveBranchUnderCheck(base: string): BranchUnderCheck | undefined {
  const branch = currentBranch();
  if (branch === '' || isBatchBranch(branch)) {
    return undefined;
  }
  if (!isLongLivedBranch(branch)) {
    return { name: branch, commitRange: `${base}..HEAD`, diffRange: `${base}...HEAD` };
  }
  const incomingRef = mergingRef();
  if (incomingRef === undefined) {
    return undefined;
  }
  const incomingBranch = branchNameOfRef(incomingRef);
  if (isReleaseLineBranch(incomingBranch)) {
    return undefined;
  }
  return {
    name: incomingBranch,
    commitRange: `HEAD..${incomingRef}`,
    diffRange: `HEAD...${incomingRef}`,
  };
}

function findProblems(target: BranchUnderCheck): string[] {
  const problems: string[] = [];
  const isNameValid =
    parseWorkBranch(target.name) !== undefined || isIntegrationBranch(target.name);
  if (!isNameValid) {
    problems.push(
      `分支名 ${target.name} 不合规则：要写成 <类型>/<简述>，比如 feat/canvas-scroll；类型是 ${BRANCH_TYPES.join('、')} 之一；集成分支写成 next/<简述>`,
    );
  }
  const invalidSubjects = listCommitSubjects(target.commitRange).filter(
    (subject) => !isValidSubject(subject),
  );
  problems.push(
    ...invalidSubjects.map((subject) => `提交信息不合规范（<类型>: <描述>）：${subject}`),
  );
  const changedFiles = listChangedFiles(target.diffRange);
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
const base = values.base ?? comparisonBranch();
// --branch：攒批时对着批次的基点逐个查要合进来的分支（scripts/merge-batch.ts）
const target =
  values.branch === undefined
    ? resolveBranchUnderCheck(base)
    : {
        name: values.branch,
        commitRange: `${base}..${values.branch}`,
        diffRange: `${base}...${values.branch}`,
      };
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
