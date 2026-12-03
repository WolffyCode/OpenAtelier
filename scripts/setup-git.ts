/**
 * 本仓库的 Git 设置，pnpm install 时自动执行：合进长期分支一律生成合并提交。
 * 快进合并不会触发 pre-merge-commit 钩子，合并前的全套检查就被绕过了，所以在这几个分支上关掉快进。
 */
import { execFileSync } from 'node:child_process';

const LONG_LIVED_BRANCHES = ['alpha', 'beta', 'release'];

for (const branch of LONG_LIVED_BRANCHES) {
  execFileSync('git', ['config', `branch.${branch}.mergeOptions`, '--no-ff']);
}
