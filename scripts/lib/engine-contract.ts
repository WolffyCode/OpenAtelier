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

/**
 * 换引擎时引擎包的写法：引擎插件直接依赖的那几个包写成什么，以及要不要用 pnpm 的 `overrides` 把所有引擎包
 * （包括间接依赖的）都钉到同一份上。
 */
export interface EngineTarget {
  /** 引擎的版本，写进步骤名。 */
  readonly version: string;
  /** 引擎插件直接依赖的引擎包 → 写法（精确版本，或者 `file:` 本地包）。 */
  readonly dependencies: Readonly<Record<string, string>>;
  /** 所有引擎包 → 写法；按 npm 上的版本跑时为空，间接依赖照引擎包自己声明的版本装。 */
  readonly overrides: Readonly<Record<string, string>>;
}

/** 一个打好的引擎包：包名、版本、文件的绝对路径。 */
export interface EngineTarball {
  readonly name: string;
  readonly version: string;
  readonly path: string;
}

/** 按 npm 上的一个精确版本跑：引擎插件依赖的几个包都换成这个版本。 */
export function engineTargetForVersion(
  enginePackages: readonly string[],
  version: string,
): EngineTarget {
  const dependencies = Object.fromEntries(enginePackages.map((name) => [name, version]));
  return { version, dependencies, overrides: {} };
}

/**
 * 按本地打好的包跑（比如从上游还没发版的代码打出来的）：每个包都得在引擎的 scope 里、版本一致，引擎插件依赖的
 * 每个包都得有；所有包经 `overrides` 钉住，间接依赖也用本地这份。
 */
export function engineTargetForTarballs(
  tarballs: readonly EngineTarball[],
  engine: { readonly packageScope: string; readonly pluginDependencies: readonly string[] },
): EngineTarget {
  const outsideScope = tarballs.filter((tarball) => !tarball.name.startsWith(engine.packageScope));
  if (tarballs.length === 0 || outsideScope.length > 0) {
    const names = outsideScope.map((tarball) => tarball.name).join('、');
    throw new Error(
      `要一组 ${engine.packageScope} 下的包${names === '' ? '' : `，这几个不是：${names}`}`,
    );
  }
  const versions = [...new Set(tarballs.map((tarball) => tarball.version))];
  const [version] = versions;
  if (version === undefined || versions.length > 1) {
    throw new Error(`包的版本不一致：${versions.join('、')}`);
  }
  const specs = new Map(tarballs.map((tarball) => [tarball.name, `file:${tarball.path}`]));
  const missing = engine.pluginDependencies.filter((name) => !specs.has(name));
  if (missing.length > 0) {
    throw new Error(`缺引擎插件依赖的包：${missing.join('、')}`);
  }
  const dependencies = Object.fromEntries(
    engine.pluginDependencies.map((name) => [name, specs.get(name) ?? '']),
  );
  return { version, dependencies, overrides: Object.fromEntries(specs) };
}

/** 把引擎插件 package.json 里引擎的几个包换成给定的写法；有哪个包不在依赖里就抛错。 */
export function pinEngineDependencies(
  manifestText: string,
  specs: Readonly<Record<string, string>>,
): string {
  const manifest: { dependencies?: Record<string, string> } = JSON.parse(manifestText);
  const dependencies = manifest.dependencies ?? {};
  for (const [name, spec] of Object.entries(specs)) {
    if (dependencies[name] === undefined) {
      throw new Error(`引擎插件没有依赖 ${name}`);
    }
    dependencies[name] = spec;
  }
  return `${JSON.stringify({ ...manifest, dependencies }, null, JSON_INDENT)}\n`;
}

/** 在 pnpm-workspace.yaml 末尾加上 `overrides`；本来就有 `overrides` 时抛错，免得悄悄盖掉。 */
export function withEngineOverrides(
  workspaceYaml: string,
  overrides: Readonly<Record<string, string>>,
): string {
  if (/^overrides:/m.test(workspaceYaml)) {
    throw new Error('pnpm-workspace.yaml 已经有 overrides，换引擎时要先合进去');
  }
  const lines = Object.entries(overrides).map(([name, spec]) => `  '${name}': '${spec}'`);
  return `${workspaceYaml.trimEnd()}\noverrides:\n${lines.join('\n')}\n`;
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
