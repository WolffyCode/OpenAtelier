/**
 * plan（需求 0184，设计第 5.2 节；插件 0247）：beta 上是不是只有从 alpha 合进来的东西、软件这次要不要发、发哪一版、
 * 变更记录列哪几条、哪些插件要构建、线上的总清单是不是最新的。结果写成 `plan.json` 交给后面的 job。
 * 这一步不跑插件代码：它写的 `plan.json` 和步骤输出是后面所有 job 的依据，插件代码起的孙进程能活过它那一步，跟它在一个
 * job 里就能改掉别的插件、甚至软件的结论。插件发不发（比指纹）在每个插件自己的构建 job 里定。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type AppChange, appChangeSchema } from '@openatelier/protocol';
import { fullVersionOf, z } from '@openatelier/sdk';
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
import { PIPELINE_ENV, verifyPassedFile } from './pipeline-environment.ts';
import { readPublishedPlugins } from './plugin-entries.ts';
import { type PluginPlan, planPlugins, planSeeds, pluginPlanSchema } from './plugin-plan.ts';
import { decideVersion, type PublishedVersion, type ReleaseDecision } from './version-gate.ts';
import { APP_ENTRY_FILE, appTagOf, PUBLISHED_CHANNEL } from './release-tags.ts';
import { git, gitSucceeds } from './repository-git.ts';
import { APP_RELEASE_UNIT, changesSince, computeVersion, versionCommitOf } from './versions.ts';

function publishedVersionOf(app: PublishedApp): PublishedVersion {
  return {
    version: app.entry.version,
    release: app.release,
    expectedAssets: [{ name: APP_ENTRY_FILE }, ...Object.values(app.entry.files)],
  };
}

/**
 * 软件的版本门禁，见 {@link decideVersion}。
 * @throws 同 {@link decideVersion}
 */
export function decideRelease(input: {
  readonly version: string;
  readonly published: readonly PublishedApp[];
  readonly isAncestorOfRelease: (commit: string) => boolean;
}): ReleaseDecision {
  return decideVersion({ ...input, published: input.published.map(publishedVersionOf) });
}

/** 软件这次：`publish` 构建、发布；`nothing` 这一版已经发过、软件从那以后没改。 */
type AppDecision = 'publish' | 'nothing';
/** 总清单这次：软件要发、或者线上的那份不是最新的（上次发到一半、撤回过、刚换过钥匙）就 `rebuild`。发了插件也要重算，那由发插件的 job 报。 */
type IndexDecision = 'rebuild' | 'keep';

const releasePlanSchema = z.object({
  isPublishing: z.boolean(),
  alphaCommit: z.string(),
  app: z.object({
    decision: z.enum(['publish', 'nothing']),
    version: z.string(),
    tag: z.string(),
    changes: z.array(appChangeSchema),
  }),
  plugins: z.record(z.string(), pluginPlanSchema),
  seeds: z.array(z.string()),
  index: z.enum(['rebuild', 'keep']),
});

/** plan 的结果，写成 `plan.json` 交给后面的 job。 */
export interface ReleasePlan {
  /** 发布开关开着、又不是手动选的 dry-run：只有这时才建、改、删 release。 */
  readonly isPublishing: boolean;
  /** 合进 beta 的那个 alpha 提交（完整的提交号）：软件和插件 release 的 tag 都打在它上面。 */
  readonly alphaCommit: string;
  readonly app: {
    readonly decision: AppDecision;
    readonly version: string;
    readonly tag: string;
    readonly changes: readonly AppChange[];
  };
  /** 打过起点标签的插件，按 id。 */
  readonly plugins: Readonly<Record<string, PluginPlan>>;
  /** 要进安装包的插件 id（需求 0268）：带 `uiRole` 的系统插件。带哪一版由 `seeds` 作业定，写在它签的 `seeds.json` 里。 */
  readonly seeds: readonly string[];
  readonly index: IndexDecision;
}

/**
 * 读 plan 写下的 `plan.json`。
 * @throws 文件读不出、格式不对时
 */
export function readReleasePlan(file: string): ReleasePlan {
  const parsed = releasePlanSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new Error(`${file} 不是 plan 写的格式`);
  }
  return parsed.data;
}

/**
 * 流水线里读 plan job 交来的 `plan.json`：先按 job 输出的 sha256 核过再读（需求 0247 一审 M2）。
 * @throws sha256 对不上、格式不对时
 */
export function readPassedReleasePlan(file: string): ReleasePlan {
  const path = resolve(file);
  verifyPassedFile(path, PIPELINE_ENV.planSha256);
  return readReleasePlan(path);
}

/**
 * beta 上不许有 alpha 以外的东西：beta 直接提交的改动没有版本号、也不在变更记录里。合进来的那个 alpha 提交之外的
 * 非合并提交、或者 beta 的树跟它不一样，都挡掉。
 * @throws 当前不在 beta 上、或者 beta 上有自己的改动时
 */
function assertBetaHoldsOnlyAlpha(repository: string): string {
  const branch = git(repository, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch !== PUBLISHED_CHANNEL) {
    throw new Error(`plan 只在 ${PUBLISHED_CHANNEL} 上跑，现在在 ${branch}`);
  }
  const alphaCommit = versionCommitOf(repository);
  const ownCommits = git(repository, ['rev-list', '--no-merges', 'HEAD', `^${alphaCommit}`]).trim();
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
  readonly indexPublicKey: string;
  readonly githubRepository: string;
}): Promise<boolean> {
  const latest = await readLatestIndex({
    store: input.store,
    releases: input.releases,
    publicKey: input.indexPublicKey,
    repository: input.githubRepository,
  });
  if (!latest.ok) {
    console.log(`线上的总清单用不了：${latest.problem}`);
    return false;
  }
  const recomputed = composeIndex({
    apps: input.published.map((app) => app.entry),
    plugins: await readPublishedPlugins(input),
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
  /** 核线上总清单用的那一把公钥（`signing.json`）。 */
  readonly indexPublicKey: string;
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
  const appDecision: AppDecision = releaseDecision === 'publish' ? 'publish' : 'nothing';
  let index: IndexDecision = 'rebuild';
  if (appDecision === 'nothing') {
    const isCurrent = await isIndexCurrent({ ...input, releases, published, withdrawals });
    index = isCurrent ? 'keep' : 'rebuild';
  }
  const entries = published.map((app) => app.entry);
  const previous = latestAvailableBeta(entries, withdrawals);
  const plugins = await planPlugins({ repository, alphaCommit, store: input.store, releases });
  return {
    isPublishing: input.isPublishing,
    alphaCommit,
    app: {
      decision: appDecision,
      version,
      tag: appTagOf(version),
      changes: changesSince(computed, previous?.version),
    },
    plugins,
    seeds: planSeeds(repository, plugins),
    index,
  };
}
