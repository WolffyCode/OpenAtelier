/**
 * 引擎这一套测试（引擎契约测试和对话主链路验收，都由 `pnpm check:engine` 跑）什么时候跟着合并门槛跑、
 * 换版本时怎么改引擎插件的依赖（需求 0017、0021）。
 * 哪些包是引擎的，从引擎插件的声明读（engine-declaration.ts），这里不写引擎的名字和包名。
 */
import { isLongLivedBranch } from './branch.ts';
import { ENGINE_PLUGIN_DIR, readEngineDeclaration } from './engine-declaration.ts';
import { currentBranch, fileDiffSince, listChangedFilesSince, mergeBase } from './git.ts';

/** 分支上的改动：改了哪些文件、锁文件的 diff。 */
export interface BranchChanges {
  readonly changedFiles: readonly string[];
  readonly lockfileDiff: string;
}

// 引擎插件本身；契约测试依赖的假接口、host 的正式入口（「装进 host」一组起的就是它）；主链路验收经过的协议、
// host-core、客户端的连接和对话、无头客户端和验收本身；测试配置和入口脚本
const ENGINE_SUITE_PATHS: readonly string[] = [
  ENGINE_PLUGIN_DIR,
  'packages/testkit/src/node/',
  'apps/host/src/',
  'packages/protocol/src/',
  'packages/host-core/src/',
  'packages/client-core/src/hosts/',
  'packages/client-core/src/conversations/',
  'packages/testkit/src/headless-client.ts',
  'tests/chain/',
  'vitest.engine.config.ts',
  'scripts/check-engine.ts',
  'scripts/lib/engine-contract.ts',
];
const JSON_INDENT = 2;
const BASE_BRANCH = 'alpha';
const LOCKFILE = 'pnpm-lock.yaml';

function isDiffBodyLine(line: string): boolean {
  const isChange = line.startsWith('+') || line.startsWith('-');
  const isFileHeader = line.startsWith('+++') || line.startsWith('---');
  return isChange && !isFileHeader;
}

/** 改动碰没碰到引擎这一套测试要测的东西：上面列的路径，或者锁文件里引擎 scope 下的包。 */
export function touchesEngineSuite(changes: BranchChanges, packageScope: string): boolean {
  const touchesPaths = changes.changedFiles.some((path) =>
    ENGINE_SUITE_PATHS.some((prefix) => path === prefix || path.startsWith(prefix)),
  );
  if (touchesPaths) {
    return true;
  }
  return changes.lockfileDiff
    .split('\n')
    .some((line) => isDiffBodyLine(line) && line.includes(packageScope));
}

/** 把引擎插件 package.json 里引擎的几个包都换成同一个精确版本；有哪个包不在依赖里就抛错。 */
export function pinEngineVersion(
  manifestText: string,
  enginePackages: readonly string[],
  version: string,
): string {
  const manifest: { dependencies?: Record<string, string> } = JSON.parse(manifestText);
  const dependencies = manifest.dependencies ?? {};
  for (const name of enginePackages) {
    if (dependencies[name] === undefined) {
      throw new Error(`引擎插件没有依赖 ${name}`);
    }
    dependencies[name] = version;
  }
  return `${JSON.stringify({ ...manifest, dependencies }, null, JSON_INDENT)}\n`;
}

/**
 * 这次检查的改动碰没碰到引擎这一套测试要测的东西。改动从哪算起：在长期分支上（合并钩子里，工作树就是合并结果）是合并前的
 * HEAD；在需求分支上是跟 alpha 的合并基点。都算到工作树为止，没提交的改动也算。
 */
export function branchTouchesEngineSuite(): boolean {
  const base = isLongLivedBranch(currentBranch()) ? 'HEAD' : mergeBase(BASE_BRANCH, 'HEAD');
  const changes = {
    changedFiles: listChangedFilesSince(base),
    lockfileDiff: fileDiffSince(base, LOCKFILE),
  };
  return touchesEngineSuite(changes, readEngineDeclaration().packageScope);
}

const ALLOW_BUILDS_KEY = 'allowBuilds:';
const ALLOWED_BUILD_LINE = /^\s+['"]?([^'":\s]+)['"]?:\s*true\s*$/;

/** pnpm-workspace.yaml 的 `allowBuilds` 里放行（值为 true）的包。 */
export function allowedBuildPackages(workspaceYaml: string): string[] {
  const lines = workspaceYaml.split('\n');
  const start = lines.findIndex((line) => line.trim() === ALLOW_BUILDS_KEY);
  if (start === -1) {
    return [];
  }
  const block = lines.slice(start + 1);
  const end = block.findIndex((line) => line.length > 0 && !/^\s/.test(line));
  return (end === -1 ? block : block.slice(0, end))
    .map((line) => ALLOWED_BUILD_LINE.exec(line)?.[1])
    .filter((name): name is string => name !== undefined);
}
