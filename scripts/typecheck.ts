/**
 * `pnpm typecheck`（需求 0242）：先编 vendor 里的 cordis，再按五份 tsconfig 逐份查。待改造名单（`scripts/lib/pending-plugins.ts`）
 * 里的路径不查：tsc 没有排除参数，所以按名单现生成派生配置（继承原来那份、`exclude` 加上名单）放在
 * `node_modules/.cache/openatelier/`，门禁、钩子、手动跑都走这一处。
 */
import { execFileSync } from 'node:child_process';
import { isFailedChild } from './lib/child-process.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from '@openatelier/sdk';
import { PENDING_PATHS } from './lib/pending-plugins.ts';

const REPOSITORY_ROOT = fileURLToPath(new URL('..', import.meta.url));
const CACHE_DIRECTORY = join(REPOSITORY_ROOT, 'node_modules', '.cache', 'openatelier');
const TSC = join(REPOSITORY_ROOT, 'node_modules', '.bin', 'tsc');
const CONFIGS = [
  'tsconfig.core.json',
  'tsconfig.client.json',
  'tsconfig.host.json',
  'tsconfig.json',
  'tsconfig.e2e.json',
] as const;
// 自己写 exclude 就盖掉了 tsc 默认排除的 node_modules，补回来
const ALWAYS_EXCLUDED = ['**/node_modules'];

function runTsc(args: readonly string[]): void {
  execFileSync(TSC, args, { cwd: REPOSITORY_ROOT, stdio: 'inherit' });
}

const showConfigSchema = z.object({ exclude: z.array(z.string()).default([]) });

/** 原来那份配置解析后的 exclude（相对仓库根）：用 tsc 自己的 `--showConfig` 读，带注释、继承的都由它管。 */
function excludesOf(config: string): string[] {
  const output = execFileSync(TSC, ['-p', config, '--showConfig'], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
  });
  return showConfigSchema.parse(JSON.parse(output)).exclude;
}

/** 在缓存目录里写一份继承 `config`、多排除名单上路径的配置，回它的路径。路径都写绝对的：派生配置不在仓库根。 */
function derivedConfigOf(config: string): string {
  const exclude = [...excludesOf(config), ...PENDING_PATHS, ...ALWAYS_EXCLUDED].map((path) =>
    path.startsWith('**') ? path : join(REPOSITORY_ROOT, path),
  );
  const derived = join(CACHE_DIRECTORY, config);
  writeFileSync(
    derived,
    `${JSON.stringify({ extends: join(REPOSITORY_ROOT, config), exclude })}\n`,
  );
  return derived;
}

try {
  runTsc(['-b', 'vendor/cordis']);
  mkdirSync(CACHE_DIRECTORY, { recursive: true });
  for (const config of CONFIGS) {
    runTsc(['-p', derivedConfigOf(config)]);
  }
} catch (error) {
  // 子进程自己没过：它已经把原因打在终端上了；起不来（找不到命令这类）原样抛出
  if (!isFailedChild(error)) {
    throw error;
  }
  process.exitCode = 1;
}
