/**
 * `pnpm check:duplication`（需求 0242）：jscpd 照 `.jscpd.json` 查重复代码，另外跳过待改造名单（`scripts/lib/pending-plugins.ts`）
 * 里的路径。命令行的 `--ignore` 会盖掉配置里的，所以把配置里的一起带上。
 */
import { execFileSync } from 'node:child_process';
import { isFailedChild } from './lib/child-process.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from '@openatelier/sdk';
import { PENDING_GLOBS } from './lib/pending-plugins.ts';

const REPOSITORY_ROOT = fileURLToPath(new URL('..', import.meta.url));
const JSCPD = join(REPOSITORY_ROOT, 'node_modules', '.bin', 'jscpd');
const configSchema = z.object({ ignore: z.array(z.string()).default([]) });

const { ignore } = configSchema.parse(
  JSON.parse(readFileSync(join(REPOSITORY_ROOT, '.jscpd.json'), 'utf8')),
);
try {
  execFileSync(JSCPD, ['.', '--ignore', [...ignore, ...PENDING_GLOBS].join(',')], {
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
