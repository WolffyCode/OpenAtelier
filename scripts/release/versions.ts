/**
 * 发布单元的版本号从 Git 历史算出来，同一个提交在哪台机器上算都一样：
 * - 起点是大版本标签 `<前缀><n>`（软件是 `major/app@<n>`），从 `n.0.0` 起；
 * - 之后 alpha 第一父链上每个「改到这个单元」的提交涨一次：标题类型是 `feat` 的涨第二位、第三位归零，其余涨第三位；
 * - 改没改到这个单元，按单元的路径规则看那个提交相对第一父提交改了哪些文件。
 * 路径规则一改，老提交重算出来的号就变了，可能比已经发出去的还小，所以一个大版本里不改：要改就同时打新的大版本标签，
 * 新规则从那里开始算（docs/releasing.md）。
 */
import { execFileSync } from 'node:child_process';
import { matchesGlob } from 'node:path';
import { fullVersionOf, releaseChannelOfBranch } from '@openatelier/sdk';

/** 哪些文件算这个单元的：命中 `include`、又不命中 `exclude` 的。 */
export interface PathRules {
  readonly include: readonly string[];
  readonly exclude: readonly string[];
}

/** 一个发布单元：大版本标签的前缀和路径规则。插件以后各是一个单元。 */
export interface ReleaseUnit {
  readonly majorTagPrefix: string;
  readonly rules: PathRules;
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
 * 软件的路径规则：会进安装包的一切，不算测试和文档。插件还编进页面时 `plugins/**` 也算软件的。
 * **一个大版本里不改**；改的话同一个合并提交上要打新的 `major/app@<n+1>`，并更新 versions.test.ts 里钉住的那份。
 */
export const APP_RELEASE_UNIT: ReleaseUnit = {
  majorTagPrefix: 'major/app@',
  rules: {
    include: [
      'apps/**',
      'packages/**',
      'plugins/**',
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
const RECORD_SEPARATOR = '\u001E';
const FIELD_SEPARATOR = '\u001F';
const FEATURE_TYPE = 'feat';
/** 提交标题的类型：`feat: …`、`fix(agents): …`、`feat!: …` 里冒号前那个词。 */
const TITLE_TYPE = /^(?<type>[a-z]+)(?:\([^)]*\))?!?:/;
const NO_MAJOR = 0;
/** 256 MB：一个大版本里的提交多了，文件列表能有几兆；给足，免得被截断。 */
const GIT_OUTPUT_LIMIT_BYTES = 268_435_456;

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

function git(repository: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', repository, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: GIT_OUTPUT_LIMIT_BYTES,
  });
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
 * 算 `head` 这个提交上某个发布单元的版本号。还没有大版本标签时是 `0.0.0`、没有变更记录（第一次发布前打起点标签）。
 * @throws git 命令失败时（不是仓库、head 不存在）
 */
export function computeVersion(
  repository: string,
  head: string,
  unit: ReleaseUnit,
): ComputedVersion {
  const start = latestMajorTag(repository, head, unit.majorTagPrefix);
  if (start === undefined) {
    return { core: '0.0.0', majorTag: null, changes: [] };
  }
  let version: CoreVersion = { major: start.major, minor: 0, patch: 0 };
  const changes: VersionChange[] = [];
  for (const commit of firstParentCommits(repository, `${start.tag}..${head}`)) {
    const touchesUnit = commit.files.some((file) => isInUnit(file, unit.rules));
    if (!touchesUnit) {
      continue;
    }
    version = bump(version, commit.title);
    changes.push({
      version: formatCore(version),
      title: commit.title,
      commit: commit.hash.slice(0, COMMIT_LENGTH),
    });
  }
  return { core: formatCore(version), majorTag: start.tag, changes: changes.toReversed() };
}

/** 当前检出的提交号前 8 位。 */
export function headCommitOf(repository: string): string {
  return git(repository, ['rev-parse', `--short=${String(COMMIT_LENGTH)}`, 'HEAD']).trim();
}

/**
 * 当前检出构建出来的软件完整版本号：算出来的三段 + 按当前分支定的通道；alpha 带 `+<提交号>`，beta、release 不带
 * （发布出去的版本号就是 tag 里那个，比如 `0.3.1-beta`）。
 */
export function appVersionOf(repository: string): string {
  const branch = git(repository, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  const channel = releaseChannelOfBranch(branch === 'HEAD' ? null : branch);
  const { core } = computeVersion(repository, 'HEAD', APP_RELEASE_UNIT);
  const build = channel === 'alpha' ? headCommitOf(repository) : null;
  return fullVersionOf(core, { channel, build });
}
