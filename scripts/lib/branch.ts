/**
 * 需求分支的命名和改动范围。分支名写成 `<类型>/<简述>`，比如 `feat/canvas-scroll`。
 * 并发开发的单位在简述里带上范围：`feat/plugin-<名字>` 只能改 plugins/<名字>/，
 * `feat/package-<名字>` 只能改 packages/<名字>/，`feat/app-<名字>` 只能改 apps/<名字>/；
 * 都不许改自己的 package.json（不许自己加依赖），可以改 docs/specs/。
 * 长期分支有两种：发版用的 alpha、beta、release，和集成分支 `next/<简述>`（需求 0236）——一批互相依赖、
 * 要整体验收的需求先一份份合进集成分支，整体验收过了再一次合回 alpha。
 */

import { COMMIT_TYPES } from './commit-message.ts';

/** 按命名规则拆开的需求分支。 */
export interface WorkBranch {
  readonly type: string;
  readonly slug: string;
}

/** 分支名允许的类型：提交信息的类型去掉 revert，另加做技术验证的 spike。 */
export const BRANCH_TYPES: readonly string[] = [
  ...COMMIT_TYPES.filter((type) => type !== 'revert'),
  'spike',
];
/** 发版用的三个长期分支。 */
export const RELEASE_LINE_BRANCHES: readonly string[] = ['alpha', 'beta', 'release'];
const SLUG_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';
const WORK_BRANCH_PATTERN = new RegExp(`^(${BRANCH_TYPES.join('|')})/(${SLUG_PATTERN})$`);
/** 集成分支名的前缀。 */
export const INTEGRATION_BRANCH_PREFIX = 'next/';
const INTEGRATION_BRANCH_PATTERN = new RegExp(`^${INTEGRATION_BRANCH_PREFIX}${SLUG_PATTERN}$`);
const SCOPED_SLUG_PATTERN = /^(plugin|package|app)-([a-z0-9-]+)$/;
const SCOPE_ROOTS: Readonly<Record<string, string>> = {
  plugin: 'plugins',
  package: 'packages',
  app: 'apps',
};
const ALWAYS_ALLOWED_PREFIX = 'docs/specs/';

// 攒批命令（scripts/merge-batch.ts，需求 0096）建的批次分支：合进来的各分支在攒批时已经逐个查过
const BATCH_BRANCH_PREFIX = 'batch/';

/** 是不是攒批命令建的批次分支（`batch/<时刻>`）。 */
export function isBatchBranch(branch: string): boolean {
  return branch.startsWith(BATCH_BRANCH_PREFIX);
}

/** 是不是 alpha、beta、release 这三个发版用的长期分支。 */
export function isReleaseLineBranch(branch: string): boolean {
  return RELEASE_LINE_BRANCHES.includes(branch);
}

/** 是不是集成分支 `next/<简述>`。 */
export function isIntegrationBranch(branch: string): boolean {
  return INTEGRATION_BRANCH_PATTERN.test(branch);
}

/** 是不是长期分支：发版用的三个，或者集成分支。 */
export function isLongLivedBranch(branch: string): boolean {
  return isReleaseLineBranch(branch) || isIntegrationBranch(branch);
}

/** 按命名规则拆开需求分支；不合规则时返回 undefined。 */
export function parseWorkBranch(branch: string): WorkBranch | undefined {
  const [, type, slug] = WORK_BRANCH_PATTERN.exec(branch) ?? [];
  if (type === undefined || slug === undefined) {
    return undefined;
  }
  return { type, slug };
}

/** 并发单位的分支允许改的目录（以 / 结尾）；不受限的分支返回 undefined。 */
export function scopeOfBranch(branch: string): string | undefined {
  const workBranch = parseWorkBranch(branch);
  if (workBranch?.type !== 'feat') {
    return undefined;
  }
  const [, kind, name] = SCOPED_SLUG_PATTERN.exec(workBranch.slug) ?? [];
  if (kind === undefined || name === undefined) {
    return undefined;
  }
  return `${SCOPE_ROOTS[kind]}/${name}/`;
}

/** 找出超出分支范围的改动。 */
export function findOutOfScopeChanges(branch: string, changedFiles: readonly string[]): string[] {
  const scope = scopeOfBranch(branch);
  if (scope === undefined) {
    return [];
  }
  const ownManifest = `${scope}package.json`;
  return changedFiles.filter((path) => {
    const isInScope = path.startsWith(scope) && path !== ownManifest;
    return !isInScope && !path.startsWith(ALWAYS_ALLOWED_PREFIX);
  });
}
