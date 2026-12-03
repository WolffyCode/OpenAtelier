/**
 * 需求分支合回 alpha 之前要满足的约定：分支名合规则，分支上每个提交的信息合规范，
 * 改了 vendor 源码就更新了修改记录，并发单位只改了自己的目录。
 * 在需求分支上，对比 --base（默认 alpha）检查当前分支；在长期分支上执行 git merge 时（pre-merge-commit 钩子），
 * 检查正在合进来的分支；其余情况不查。
 */
import { parseArgs } from 'node:util';
import {
  BRANCH_TYPES,
  findOutOfScopeChanges,
  isLongLivedBranch,
  parseWorkBranch,
} from './lib/branch.ts';
import { isValidSubject } from './lib/commit-message.ts';
import {
  branchNameOfRef,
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
  if (branch === '') {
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
  if (isLongLivedBranch(incomingBranch)) {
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
  if (parseWorkBranch(target.name) === undefined) {
    problems.push(
      `分支名 ${target.name} 不合规则：要写成 <类型>/<简述>，比如 feat/canvas-scroll；类型是 ${BRANCH_TYPES.join('、')} 之一`,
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

const { values } = parseArgs({ options: { base: { type: 'string', default: 'alpha' } } });
const target = resolveBranchUnderCheck(values.base);
if (target === undefined) {
  console.log('当前不在需求分支上，也没有需求分支正在合进来，不做分支检查');
  process.exit(0);
}
const problems = findProblems(target);
if (problems.length > 0) {
  problems.forEach((problem) => console.error(problem));
  process.exit(1);
}
console.log(`分支 ${target.name} 检查通过`);
