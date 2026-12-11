/**
 * `pnpm lint`、`pnpm lint:fix`（需求 0242）：oxlint 照 `.oxlintrc.json` 查，另外跳过待改造名单（`scripts/lib/pending-plugins.ts`）
 * 里的路径。参数原样交给 oxlint（`--fix`、门禁挑出的目录和文件）。
 */
import { execFileSync } from 'node:child_process';
import { isFailedChild } from './lib/child-process.ts';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PENDING_GLOBS } from './lib/pending-plugins.ts';

const REPOSITORY_ROOT = fileURLToPath(new URL('..', import.meta.url));
const OXLINT = join(REPOSITORY_ROOT, 'node_modules', '.bin', 'oxlint');
// argv 的前两项是 node 和这个脚本
const ARGUMENTS_START = 2;

const ignores = PENDING_GLOBS.map((glob) => `--ignore-pattern=${glob}`);
try {
  execFileSync(OXLINT, ['--type-aware', ...ignores, ...process.argv.slice(ARGUMENTS_START)], {
    cwd: REPOSITORY_ROOT,
    stdio: 'inherit',
  });
} catch (error) {
  // 子进程自己没过：它已经把原因打在终端上了；起不来（找不到命令这类）原样抛出
  if (!isFailedChild(error)) {
    throw error;
  }
  process.exitCode = 1;
}
