/**
 * 发布单元的版本号从 Git 历史算出来，同一个提交在哪台机器上算都一样：
 * - 起点是大版本标签 `<前缀><n>`（软件是 `major/app@<n>`），从 `n.0.0` 起；
 * - 之后 alpha 第一父链上每个「改到这个单元」的提交涨一次：标题类型是 `feat` 的涨第二位、第三位归零，其余涨第三位；
 * - 改没改到这个单元，按单元的路径规则看那个提交相对第一父提交改了哪些文件；单元带锁文件规则的（插件），提交改了
 *   `pnpm-lock.yaml`、而且这个单元的依赖足迹变了也算（`lockfile-footprint.ts`）。
 * 路径规则一改，老提交重算出来的号就变了，可能比已经发出去的还小，所以一个大版本里不改：要改就同时打新的大版本标签，
 * 新规则从那里开始算（docs/releasing.md）。
 * beta、release 分支上只有一次次「把 alpha 的某个提交合进来」，号按合进来的那个 alpha 提交算，不按它们自己的第一父链。
 */
import { matchesGlob } from 'node:path';
import type { AppChange } from '@openatelier/protocol';
import {
  compareVersions,
  fullVersionOf,
  type ReleaseChannel,
  releaseChannelOfBranch,
} from '@openatelier/sdk';
import { changesLockfileFootprint, LOCKFILE, type LockfileRule } from './lockfile-footprint.ts';
import { PUBLISHED_CHANNEL } from './release-tags.ts';
import { FIELD_SEPARATOR, git, RECORD_SEPARATOR } from './repository-git.ts';

/** 哪些文件算这个单元的：命中 `include`、又不命中 `exclude` 的。 */
export interface PathRules {
  readonly include: readonly string[];
  readonly exclude: readonly string[];
}

/** 一个发布单元：大版本标签的前缀、路径规则，可选的锁文件规则。软件一个单元，每个插件各一个。 */
export interface ReleaseUnit {
  readonly majorTagPrefix: string;
  readonly rules: PathRules;
  readonly lockfile?: LockfileRule;
}

/** 涨过号的一次提交：涨完以后的三段号、提交标题、提交号前 8 位。 */
interface VersionChange {
  readonly version: string;
  readonly title: string;
  readonly commit: string;
}

/** 算到某个提交为止：三段号、起点标签（没有起点是 null）、从起点到这里涨过号的提交（最新的在前）。 */
export interface ComputedVersion {
  readonly core: string;
  readonly majorTag: string | null;
  readonly changes: readonly VersionChange[];
}

/**
 * 软件的路径规则：会进安装包的一切，不算测试和文档。插件各自发版（需求 0247），`plugins/**` 不算软件的。
 * **一个大版本里不改**；改的话同一个合并提交上要打新的 `major/app@<n+1>`，并更新 versions.test.ts 里钉住的那份。
 */
export const APP_RELEASE_UNIT: ReleaseUnit = {
  majorTagPrefix: 'major/app@',
  rules: {
    include: [
      'apps/**',
      'packages/**',
      'vendor/**',
      'scripts/release/**',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'tsconfig*.json',
    ],
    exclude: [
      '**/*.test.*',
      '**/*.spec.*',
      '**/e2e/**',
      '**/testing/**',
      '**/testing.ts',
      '**/testing.tsx',
      'tests/**',
      'docs/**',
      '**/README.md',
    ],
  },
};

const COMMIT_LENGTH = 8;
const FEATURE_TYPE = 'feat';
/** 提交标题的类型：`feat: …`、`fix(agents): …`、`feat!: …` 里冒号前那个词。 */
const TITLE_TYPE = /^(?<type>[a-z]+)(?:\([^)]*\))?!?:/;
const NO_MAJOR = 0;
/** alpha 分支在本地可能叫的名字：本机是 `alpha`，CI 里 checkout 带全历史时只有 `origin/alpha`。 */
const ALPHA_REFS = ['alpha', 'origin/alpha'] as const;

interface CommitRecord {
  readonly hash: string;
  readonly title: string;
  readonly files: readonly string[];
}

interface CoreVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

export function isInUnit(file: string, rules: PathRules): boolean {
  const isIncluded = rules.include.some((pattern) => matchesGlob(file, pattern));
  return isIncluded && !rules.exclude.some((pattern) => matchesGlob(file, pattern));
}

/** head 之前（含）最新的大版本标签：前缀相同、编号最大的那个。没有就是 undefined。 */
function latestMajorTag(
  repository: string,
  head: string,
  prefix: string,
): { readonly tag: string; readonly major: number } | undefined {
  const tags = git(repository, ['tag', '--merged', head, '--list', `${prefix}*`])
    .split('\n')
    .filter((tag) => tag !== '');
  const numbered = tags
    .map((tag) => ({ tag, major: Number(tag.slice(prefix.length)) }))
    .filter((entry) => Number.isSafeInteger(entry.major) && entry.major >= NO_MAJOR);
  return numbered.toSorted((left, right) => right.major - left.major)[0];
}

/** 从起点到 head 的第一父链，从旧到新；合并提交只看它相对第一父提交改了什么。 */
function firstParentCommits(repository: string, range: string): CommitRecord[] {
  const output = git(repository, [
    'log',
    '--first-parent',
    '-m',
    '--reverse',
    '--name-only',
    `--format=${RECORD_SEPARATOR}%H${FIELD_SEPARATOR}%s`,
    range,
  ]);
  return output
    .split(RECORD_SEPARATOR)
    .filter((record) => record.trim() !== '')
    .map((record) => {
      const [header = '', ...fileLines] = record.split('\n');
      const [hash = '', title = ''] = header.split(FIELD_SEPARATOR);
      return { hash, title, files: fileLines.filter((line) => line !== '') };
    });
}

function touchesUnit(repository: string, commit: CommitRecord, unit: ReleaseUnit): boolean {
  if (commit.files.some((file) => isInUnit(file, unit.rules))) {
    return true;
  }
  const changesLockfile = commit.files.includes(LOCKFILE);
  return (
    unit.lockfile !== undefined &&
    changesLockfile &&
    changesLockfileFootprint(repository, commit.hash, unit.lockfile)
  );
}

/** 提交号的短写法（前 8 位）：变更记录、构建信息、产物清单的 `build.commit` 都写它。 */
export function shortCommitOf(commit: string): string {
  return commit.slice(0, COMMIT_LENGTH);
}

function bump(version: CoreVersion, title: string): CoreVersion {
  const type = TITLE_TYPE.exec(title)?.groups?.type;
  if (type === FEATURE_TYPE) {
    return { ...version, minor: version.minor + 1, patch: 0 };
  }
  return { ...version, patch: version.patch + 1 };
}

function formatCore(version: CoreVersion): string {
  return `${String(version.major)}.${String(version.minor)}.${String(version.patch)}`;
}

/**
 * 浅克隆里看不到起点标签和完整的第一父链，算出来的号会小，而且不报错，所以直接拒绝。
 * @throws 仓库是浅克隆时
 */
function assertFullHistory(repository: string): void {
  if (git(repository, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    throw new Error(
      '浅克隆里算不出版本号（要从大版本标签起的全部历史和标签）：CI 的 checkout 要 fetch-depth: 0',
    );
  }
}

function hasCommit(repository: string, ref: string): boolean {
  try {
    git(repository, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    // 没有这个分支（git 以 1 退出）
    return false;
  }
}

/**
 * 软件的版本号按哪个提交算：本机、功能分支和 alpha 上是当前提交；beta、release 上是合进来的那个 alpha 提交，
 * 也就是当前提交和 alpha 最近的共同祖先（本地的 `alpha`、`origin/alpha` 哪个新用哪个）。
 * @throws beta、release 上本地没有 alpha 分支的历史时
 */
export function versionCommitOf(repository: string): string {
  const channel = channelOf(repository);
  if (channel === 'alpha') {
    return git(repository, ['rev-parse', 'HEAD']).trim();
  }
  const alphaRefs = ALPHA_REFS.filter((ref) => hasCommit(repository, ref));
  if (alphaRefs.length === 0) {
    throw new Error(
      `${channel} 的版本号按合进来的 alpha 提交算，要有 alpha 分支的历史：本机先 git fetch，CI 的 checkout 要 fetch-depth: 0`,
    );
  }
  // 多给几个分支时，git 算的是当前提交跟「把它们合在一起」的共同祖先，正好是哪个新用哪个
  return git(repository, ['merge-base', 'HEAD', ...alphaRefs]).trim();
}

function channelOf(repository: string): ReleaseChannel {
  const branch = git(repository, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  return releaseChannelOfBranch(branch === 'HEAD' ? null : branch);
}

/**
 * 算 `head` 这个提交上某个发布单元的版本号。还没有大版本标签时是 `0.0.0`、没有变更记录（第一次发布前打起点标签）。
 * @throws git 命令失败时（不是仓库、head 不存在）
 */
export function computeVersion(
  repository: string,
  head: string,
  unit: ReleaseUnit,
): ComputedVersion {
  assertFullHistory(repository);
  const start = latestMajorTag(repository, head, unit.majorTagPrefix);
  if (start === undefined) {
    return { core: '0.0.0', majorTag: null, changes: [] };
  }
  let version: CoreVersion = { major: start.major, minor: 0, patch: 0 };
  const changes: VersionChange[] = [];
  for (const commit of firstParentCommits(repository, `${start.tag}..${head}`)) {
    if (!touchesUnit(repository, commit, unit)) {
      continue;
    }
    version = bump(version, commit.title);
    changes.push({
      version: formatCore(version),
      title: commit.title,
      commit: shortCommitOf(commit.hash),
    });
  }
  return { core: formatCore(version), majorTag: start.tag, changes: changes.toReversed() };
}

/**
 * 当前检出构建出来的软件算哪个提交（前 8 位）：就是 `versionCommitOf` 那个。alpha 和功能分支上是当前提交；beta、release
 * 上是合进来的那个 alpha 提交，跟版本号、软件 release 的 tag、变更记录说的是同一个提交（beta 的代码跟它一模一样，
 * 发布流水线的 plan 核过）。
 * @throws 浅克隆、beta 和 release 上没有 alpha 分支的历史时
 */
export function buildCommitOf(repository: string): string {
  return shortCommitOf(versionCommitOf(repository));
}

/**
 * 当前检出构建出来的一个发布单元的完整版本号和那次计算：在 `versionCommitOf` 那个提交上算出来的三段 + 按当前分支定的
 * 通道；alpha 带 `+<提交号>`，beta、release 不带（发布出去的版本号就是 tag 里那个，比如 `0.3.1-beta`）。软件和插件
 * （需求 0241，每个插件一个单元）都用它。
 * @throws 浅克隆、beta 和 release 上没有 alpha 分支的历史时
 */
export function unitVersionOf(
  repository: string,
  unit: ReleaseUnit,
): { readonly version: string; readonly computed: ComputedVersion } {
  const channel = channelOf(repository);
  const computed = computeVersion(repository, versionCommitOf(repository), unit);
  const build = channel === 'alpha' ? buildCommitOf(repository) : null;
  return { version: fullVersionOf(computed.core, { channel, build }), computed };
}

/**
 * 当前检出构建出来的软件完整版本号，见 {@link unitVersionOf}。
 * @throws 浅克隆、beta 和 release 上没有 alpha 分支的历史时
 */
export function appVersionOf(repository: string): string {
  return unitVersionOf(repository, APP_RELEASE_UNIT).version;
}

/** 一份软件条目最多列几条变更；软件在确认卡里只显示「你现在用的」到「要装的」之间那几条。 */
const CHANGES_LIMIT = 50;

/**
 * 软件条目的变更记录：`computeVersion` 给的、比上一个 beta 新的那些（最新的在前，最多 50 条），版本号写成完整的
 * beta 版本号。没有上一个 beta 时从起点标签起全部算上。
 */
export function changesSince(
  computed: ComputedVersion,
  previousVersion: string | undefined,
): AppChange[] {
  return computed.changes
    .map((change) => ({
      ...change,
      version: fullVersionOf(change.version, { channel: PUBLISHED_CHANNEL, build: null }),
    }))
    .filter(
      (change) =>
        previousVersion === undefined || compareVersions(change.version, previousVersion) > 0,
    )
    .slice(0, CHANGES_LIMIT);
}
