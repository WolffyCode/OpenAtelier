/**
 * plan（需求 0184，设计第 5.2 节）：beta 上是不是只有从 alpha 合进来的东西、这次要不要发、发哪一版、变更记录列哪几条、
 * 线上的总清单是不是最新的。结果写成 `plan.json` 交给后面的 job。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { type AppChange, appEntrySchema } from '@openatelier/protocol';
import type { TrustedIndexKey } from '@openatelier/host-core/release-signing';
import { compareVersions, fullVersionOf } from '@openatelier/sdk';
import type { GitHubRelease, ReleaseStore } from './github-releases.ts';
import {
  composeIndex,
  hasSameContent,
  latestAvailableBeta,
  type PublishedApp,
  readLatestIndex,
  readPublishedApps,
  readWithdrawals,
  type Withdrawal,
} from './release-index.ts';
import { APP_ENTRY_FILE, appTagOf } from './release-tags.ts';
import {
  APP_RELEASE_UNIT,
  type ComputedVersion,
  computeVersion,
  versionCommitOf,
} from './versions.ts';

/** 一份软件条目最多列几条变更；软件在确认卡里只显示「你现在用的」到「要装的」之间那几条。 */
const CHANGES_LIMIT = 50;
const PUBLISHED_CHANNEL = 'beta';

/**
 * - `publish`：没发过这一版，构建、发布、重算总清单；
 * - `unchanged`：这一版已经发过、而且软件从那以后没改，只看总清单是不是最新的。
 */
export type ReleaseDecision = 'publish' | 'unchanged';

function hasAllAssets(app: PublishedApp): boolean {
  const expected = [{ name: APP_ENTRY_FILE, size: undefined }, ...Object.values(app.entry.files)];
  return expected.every((file) =>
    app.release.assets.some(
      (asset) => asset.name === file.name && (file.size === undefined || asset.size === file.size),
    ),
  );
}

/**
 * 版本门禁：跟已发布的软件 release（撤回过的也算）比。
 * - 没发过、或者比已发布的最高版本大：发；
 * - 跟已发布的某一版一样，而且那一版的提交是这次 alpha 提交的祖先（或者就是它）、附件齐全：软件没改
 *   （只改了文档的合并进 beta 也是这样：版本号不变、提交变了）；
 * - 其余都失败，不覆盖已经发出去的包。
 * @throws 版本比已发布的小、一样但提交不是祖先、一样但附件不齐时
 */
export function decideRelease(input: {
  readonly version: string;
  readonly published: readonly PublishedApp[];
  readonly isAncestorOfRelease: (commit: string) => boolean;
}): ReleaseDecision {
  const versions = input.published.map((app) => app.entry.version);
  const highest = versions.toSorted((left, right) => compareVersions(right, left))[0];
  if (highest === undefined || compareVersions(input.version, highest) > 0) {
    return 'publish';
  }
  const same = input.published.find((app) => app.entry.version === input.version);
  if (same === undefined) {
    throw new Error(`算出来的版本 ${input.version} 比已发布的最高版本 ${highest} 小：不发`);
  }
  if (!input.isAncestorOfRelease(same.release.targetCommit)) {
    throw new Error(
      `${input.version} 已经从 ${same.release.targetCommit} 发过，这次合进来的 alpha 提交不在它后面：不覆盖`,
    );
  }
  if (!hasAllAssets(same)) {
    throw new Error(`${input.version} 已经发过，但 release ${same.release.tag} 的附件不齐`);
  }
  return 'unchanged';
}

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

/**
 * 这次运行要做什么：
 * - `publish`：构建、发布软件、重算总清单；
 * - `refresh-index`：软件没改，但线上的总清单不是最新的（上次发到一半、撤回过、刚换过钥匙），只重算总清单；
 * - `nothing`：都是最新的，到此为止。
 */
export type PlanDecision = 'publish' | 'refresh-index' | 'nothing';
const PLAN_DECISIONS: readonly PlanDecision[] = ['publish', 'refresh-index', 'nothing'];

/** plan 的结果，写成 `plan.json` 交给后面的 job。 */
export interface ReleasePlan {
  readonly decision: PlanDecision;
  /** 发布开关开着、又不是手动选的 dry-run：只有这时才建、改、删 release。 */
  readonly isPublishing: boolean;
  /** 合进 beta 的那个 alpha 提交（完整的提交号）：软件 release 的 tag 打在它上面。 */
  readonly alphaCommit: string;
  readonly version: string;
  readonly tag: string;
  readonly changes: readonly AppChange[];
}

const planDraftSchema = appEntrySchema.pick({ version: true, tag: true, changes: true });

function isPlanDecision(value: unknown): value is PlanDecision {
  return PLAN_DECISIONS.some((decision) => decision === value);
}

/**
 * 读 plan 写下的 `plan.json`。
 * @throws 文件读不出、格式不对时
 */
export function readReleasePlan(file: string): ReleasePlan {
  const record: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const decision: unknown = Reflect.get(Object(record), 'decision');
  const isPublishing: unknown = Reflect.get(Object(record), 'isPublishing');
  const alphaCommit: unknown = Reflect.get(Object(record), 'alphaCommit');
  const draft = planDraftSchema.safeParse(record);
  const isWellFormed =
    isPlanDecision(decision) &&
    typeof isPublishing === 'boolean' &&
    typeof alphaCommit === 'string' &&
    draft.success;
  if (!isWellFormed) {
    throw new Error(`${file} 不是 plan 写的格式`);
  }
  return { decision, isPublishing, alphaCommit, ...draft.data };
}

function git(repository: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8' }).trim();
}

function gitSucceeds(repository: string, args: readonly string[]): boolean {
  return spawnSync('git', ['-C', repository, ...args], { stdio: 'ignore' }).status === 0;
}

/**
 * beta 上不许有 alpha 以外的东西：beta 直接提交的改动没有版本号、也不在变更记录里。合进来的那个 alpha 提交之外的
 * 非合并提交、或者 beta 的树跟它不一样，都挡掉。
 * @throws 当前不在 beta 上、或者 beta 上有自己的改动时
 */
function assertBetaHoldsOnlyAlpha(repository: string): string {
  const branch = git(repository, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== PUBLISHED_CHANNEL) {
    throw new Error(`plan 只在 ${PUBLISHED_CHANNEL} 上跑，现在在 ${branch}`);
  }
  const alphaCommit = versionCommitOf(repository);
  const ownCommits = git(repository, ['rev-list', '--no-merges', 'HEAD', `^${alphaCommit}`]);
  if (ownCommits !== '') {
    throw new Error(`${PUBLISHED_CHANNEL} 上有 alpha 以外的提交，先删掉：\n${ownCommits}`);
  }
  if (!gitSucceeds(repository, ['diff', '--quiet', alphaCommit, 'HEAD'])) {
    throw new Error(`${PUBLISHED_CHANNEL} 的代码跟合进来的 alpha 提交 ${alphaCommit} 不一样`);
  }
  return alphaCommit;
}

/** 线上的总清单是不是已经跟按已发布的 release 重算出来的一样。 */
async function isIndexCurrent(input: {
  readonly store: ReleaseStore;
  readonly releases: readonly GitHubRelease[];
  readonly published: readonly PublishedApp[];
  readonly withdrawals: readonly Withdrawal[];
  readonly trustedKeys: readonly TrustedIndexKey[];
  readonly githubRepository: string;
}): Promise<boolean> {
  const latest = await readLatestIndex({
    store: input.store,
    releases: input.releases,
    trustedKeys: input.trustedKeys,
    repository: input.githubRepository,
  });
  if (!latest.ok) {
    console.log(`线上的总清单用不了：${latest.problem}`);
    return false;
  }
  const recomputed = composeIndex({
    apps: input.published.map((app) => app.entry),
    withdrawals: input.withdrawals,
    sequence: latest.index.sequence,
    generatedAt: latest.index.generatedAt,
    repository: input.githubRepository,
  });
  return hasSameContent(latest.index, recomputed);
}

/**
 * 在 beta 的检出上算这次要做什么。只读：不建、不改、不删任何东西。
 * @throws 不在 beta、beta 上有自己的改动、版本门禁不过、已发布的 release 读不出时
 */
export async function planRelease(input: {
  /** 本地检出（要有完整历史和 tag）。 */
  readonly repository: string;
  readonly store: ReleaseStore;
  /** 核线上总清单用的公钥（`signing.json`）。 */
  readonly trustedKeys: readonly TrustedIndexKey[];
  /** GitHub 上的 `owner/name`。 */
  readonly githubRepository: string;
  readonly isPublishing: boolean;
}): Promise<ReleasePlan> {
  const { repository } = input;
  const alphaCommit = assertBetaHoldsOnlyAlpha(repository);
  const computed = computeVersion(repository, alphaCommit, APP_RELEASE_UNIT);
  const version = fullVersionOf(computed.core, { channel: PUBLISHED_CHANNEL, build: null });
  const releases = await input.store.list();
  const published = await readPublishedApps(input.store, releases);
  const withdrawals = readWithdrawals(repository);
  const releaseDecision = decideRelease({
    version,
    published,
    isAncestorOfRelease: (commit) =>
      gitSucceeds(repository, ['merge-base', '--is-ancestor', commit, alphaCommit]),
  });
  let decision: PlanDecision = 'publish';
  if (releaseDecision === 'unchanged') {
    const isCurrent = await isIndexCurrent({ ...input, releases, published, withdrawals });
    decision = isCurrent ? 'nothing' : 'refresh-index';
  }
  const entries = published.map((app) => app.entry);
  const previous = latestAvailableBeta(entries, withdrawals);
  return {
    decision,
    isPublishing: input.isPublishing,
    alphaCommit,
    version,
    tag: appTagOf(version),
    changes: changesSince(computed, previous?.version),
  };
}
