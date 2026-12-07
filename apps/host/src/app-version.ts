// 软件的完整版本号（需求 0107）：第 ② 步 host 从源码跑、没有构建，启动时自己拼。拼法跟页面构建同一个（sdk 的
// fullVersionOf、releaseChannelOfBranch）：根 package.json 的三段 + 按所在分支定的通道 + `+<提交号>`。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareVersions, fullVersionOf, releaseChannelOfBranch } from '@openatelier/sdk';

// 版本只写在仓库根的 package.json（插件机制设计第 8.1 节）；按仓库里的位置找，跟 testkit 找 host 入口一样
const ROOT_PACKAGE = new URL('../../../package.json', import.meta.url);
const REPOSITORY = fileURLToPath(new URL('../../../', import.meta.url));
const COMMIT_LENGTH = 8;
const DETACHED_HEAD = 'HEAD';

function readCoreVersion(): string {
  const value: unknown = JSON.parse(readFileSync(ROOT_PACKAGE, 'utf8'));
  const version: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'version') : undefined;
  if (typeof version !== 'string') {
    throw new TypeError('仓库根的 package.json 里没有 version');
  }
  return version;
}

function git(args: readonly string[]): string | null {
  try {
    return execFileSync('git', ['-C', REPOSITORY, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // 不在 Git 仓库里（比如以后打包了）、没装 git：没有提交号和分支，照「拿不到」处理
    return null;
  }
}

/**
 * 软件的完整版本号，比如 `0.0.0-alpha+1a2b3c4d`：分支是 `alpha`、`beta`、`release` 时用它当通道，别的分支、分离的
 * HEAD 都是 `alpha`；提交号取前 8 位，拿不到就不带。
 * @throws 根 package.json 读不出、版本号不是三段时
 */
export function readAppVersion(): string {
  const branch = git(['rev-parse', '--abbrev-ref', DETACHED_HEAD]);
  const commit = git(['rev-parse', `--short=${String(COMMIT_LENGTH)}`, DETACHED_HEAD]);
  return fullVersionOf(readCoreVersion(), {
    channel: releaseChannelOfBranch(branch === DETACHED_HEAD ? null : branch),
    build: commit,
  });
}

/**
 * 两个完整版本号是不是同一版：比三段、通道和序号，不比 `+` 后面的提交号——同一个号、不同提交的开发 host 不该互相
 * 请退。认不出的版本号（比如老 host 记的 `0.0.0`）算不同。
 */
export function isSameRelease(running: string | null, expected: string): boolean {
  if (running === null) {
    return false;
  }
  try {
    return compareVersions(running, expected) === 0;
  } catch {
    // 版本号格式不对：是老版本的 host 记的，当成不同版，请它退出
    return false;
  }
}
