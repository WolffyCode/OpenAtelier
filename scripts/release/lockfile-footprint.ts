/**
 * 锁文件里一个发布单元的「依赖足迹」（需求 0247，设计第 8.5 节）：插件打进包的第三方依赖不在它的目录里，路径规则看不到，
 * 只改依赖时版本号也要涨，不然指纹变了版本号不变。一个提交改了 `pnpm-lock.yaml`，就比它和第一父提交上的足迹，
 * 不一样就算改到这个单元。
 *
 * 足迹 = `importers[<单元的目录>]` 整段 + 从它的 `dependencies`、`optionalDependencies` 出发、在 `snapshots` 里能走到的
 * 全部包 + 根 `importers['.']` 里构建工具那几个包（和它们能走到的包）。`link:` 的工作区包不算：它们是共享模块（不进包），
 * 或者打包检查不让入口引用。锁文件里别人的依赖变了，足迹不变。
 */
import { isDeepStrictEqual } from 'node:util';
import { z } from '@openatelier/sdk';
import { parse } from 'yaml';
import { git, gitSucceeds } from './repository-git.ts';

export const LOCKFILE = 'pnpm-lock.yaml';

/** 单元在锁文件里看哪一段：自己的 importer（仓库根起的目录），加上根 importer 里算成构建工具的几个包。 */
export interface LockfileRule {
  readonly importer: string;
  readonly rootPackages: readonly string[];
}

const ROOT_IMPORTER = '.';
const LINK_PREFIX = 'link:';
const PACKAGE_VERSION_SEPARATOR = '@';
/** 版本后面括号里是 peer 依赖，里面也有 `@`，判别名时先去掉。 */
const PEER_SUFFIX_START = '(';

const dependencyMapSchema = z.record(z.string(), z.object({ version: z.string() }).loose());
const importerSchema = z
  .object({
    dependencies: dependencyMapSchema.optional(),
    devDependencies: dependencyMapSchema.optional(),
    optionalDependencies: dependencyMapSchema.optional(),
  })
  .loose();
const snapshotSchema = z
  .object({
    dependencies: z.record(z.string(), z.string()).optional(),
    optionalDependencies: z.record(z.string(), z.string()).optional(),
  })
  .loose();
const lockfileSchema = z
  .object({
    importers: z.record(z.string(), importerSchema).optional(),
    snapshots: z.record(z.string(), snapshotSchema.nullable()).optional(),
  })
  .loose();

type Lockfile = z.output<typeof lockfileSchema>;
type Importer = z.output<typeof importerSchema>;

interface Footprint {
  readonly importer: Importer | null;
  readonly rootPackages: Readonly<Record<string, unknown>>;
  readonly packages: readonly string[];
}

/**
 * 依赖在 `snapshots` 里的键。一般是 `名字@版本(peer…)`；npm 别名（`"别名": "npm:真名@版本"`）在锁文件里写成
 * `别名: 真名@版本`，版本那一栏本身就是键。
 */
function packageKeyOf(name: string, version: string): string | undefined {
  if (version.startsWith(LINK_PREFIX)) {
    return undefined;
  }
  const [resolvedVersion = ''] = version.split(PEER_SUFFIX_START);
  const isAlias = resolvedVersion.includes(PACKAGE_VERSION_SEPARATOR);
  return isAlias ? version : `${name}${PACKAGE_VERSION_SEPARATOR}${version}`;
}

/** 从起点包出发，在 `snapshots` 里能走到的全部包（`名字@版本(peer…)`），排好序。 */
function reachablePackages(lockfile: Lockfile, starts: readonly string[]): string[] {
  const snapshots = lockfile.snapshots ?? {};
  const seen = new Set<string>();
  const pending = [...starts];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const snapshot = snapshots[key];
    const next = { ...snapshot?.dependencies, ...snapshot?.optionalDependencies };
    for (const [name, version] of Object.entries(next)) {
      const nextKey = packageKeyOf(name, version);
      if (nextKey !== undefined) {
        pending.push(nextKey);
      }
    }
  }
  return [...seen].toSorted();
}

function startsOf(dependencies: Importer['dependencies'], names?: readonly string[]): string[] {
  return Object.entries(dependencies ?? {})
    .filter(([name]) => names === undefined || names.includes(name))
    .map(([name, entry]) => packageKeyOf(name, entry.version))
    .filter((key) => key !== undefined);
}

function footprintOf(lockfile: Lockfile | null, rule: LockfileRule): Footprint | null {
  if (lockfile === null) {
    return null;
  }
  const importer = lockfile.importers?.[rule.importer] ?? null;
  const root = lockfile.importers?.[ROOT_IMPORTER];
  const rootDependencies = { ...root?.dependencies, ...root?.devDependencies };
  const rootPackages = Object.fromEntries(
    rule.rootPackages.map((name) => [name, rootDependencies[name] ?? null]),
  );
  const starts = [
    ...startsOf(importer?.dependencies),
    ...startsOf(importer?.optionalDependencies),
    ...startsOf(rootDependencies, rule.rootPackages),
  ];
  return { importer, rootPackages, packages: reachablePackages(lockfile, starts) };
}

/**
 * 一次运行里读过的锁文件，按 blob 记：plan 一次要给好几个插件算版本，同一个提交的锁文件只解析一次。
 * 键是 blob 的对象号，内容不会变，不用失效。
 */
const parsedLockfiles = new Map<string, Lockfile>();

/** 某个提交上的锁文件；这个提交没有锁文件（或者没有这个提交）是 null。 */
function lockfileAt(repository: string, commit: string): Lockfile | null {
  const object = `${commit}:${LOCKFILE}`;
  if (!gitSucceeds(repository, ['cat-file', '-e', object])) {
    return null;
  }
  const blob = git(repository, ['rev-parse', object]).trim();
  const cached = parsedLockfiles.get(blob);
  if (cached !== undefined) {
    return cached;
  }
  const parsed = lockfileSchema.parse(parse(git(repository, ['cat-file', 'blob', blob])));
  parsedLockfiles.set(blob, parsed);
  return parsed;
}

/**
 * 这个提交相对它的第一父提交，有没有改到单元的依赖足迹。调用方只在提交改了 `pnpm-lock.yaml` 时问。
 * @throws 锁文件不是 pnpm 的格式时
 */
export function changesLockfileFootprint(
  repository: string,
  commit: string,
  rule: LockfileRule,
): boolean {
  const before = footprintOf(lockfileAt(repository, `${commit}^1`), rule);
  const after = footprintOf(lockfileAt(repository, commit), rule);
  return !isDeepStrictEqual(before, after);
}
