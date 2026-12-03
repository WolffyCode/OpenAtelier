/**
 * 改了复制进来的 cordis 源码，就必须在同一个提交里更新 vendor/README.md 的本地修改记录。
 * pre-commit 钩子查暂存区；合回 alpha 之前 scripts/check-branch.ts 再按整个分支查一遍。
 */
import { listStagedFiles } from './lib/git.ts';

const VENDOR_SOURCE_PATTERN = /^vendor\/cordis\/[^/]+\/src\//;
const VENDOR_MANIFEST = 'vendor/README.md';

/** 改动里动了 vendor 源码却没更新清单时，返回动到的源码文件。 */
export function findUnloggedVendorChanges(changedFiles: readonly string[]): string[] {
  if (changedFiles.includes(VENDOR_MANIFEST)) {
    return [];
  }
  return changedFiles.filter((path) => VENDOR_SOURCE_PATTERN.test(path));
}

if (import.meta.main) {
  const unlogged = findUnloggedVendorChanges(listStagedFiles());
  if (unlogged.length > 0) {
    console.error(`改了 vendor 源码，但没在 ${VENDOR_MANIFEST} 里记本地修改：`);
    unlogged.forEach((path) => console.error(`  ${path}`));
    process.exit(1);
  }
}
