/**
 * 本仓库的 Git 设置，pnpm install 时自动执行：合进长期分支一律生成合并提交。
 * 快进合并不会触发 pre-merge-commit 钩子，合并前的全套检查就被绕过了，所以在这几个分支上关掉快进。
 * 集成分支是开工时才拉的，装依赖时可能还没有：拉了之后再跑一次 `node scripts/setup-git.ts`（docs/development.md）。
 */
import { execFileSync } from 'node:child_process';
import { RELEASE_LINE_BRANCHES } from './lib/branch.ts';
import { listIntegrationBranches } from './lib/git.ts';

for (const branch of [...RELEASE_LINE_BRANCHES, ...listIntegrationBranches()]) {
  execFileSync('git', ['config', `branch.${branch}.mergeOptions`, '--no-ff']);
}
