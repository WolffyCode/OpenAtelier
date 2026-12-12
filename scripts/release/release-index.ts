/**
 * 总清单是算出来的，不是改出来的（需求 0184，设计第 5.4 节）：每次都从全部已发布的 release 和 `withdrawn/` 记号
 * 整份重算，所以并发组顶掉、重跑、发到一半失败，下一次都会整份补上。plan 判断「线上那份是不是最新的」和 index
 * 生成新的一份，用的都是这里。
 */
import { isDeepStrictEqual } from 'node:util';
import {
  type AppEntry,
  appEntrySchema,
  RELEASE_INDEX_FORMAT,
  type ReleaseIndex,
} from '@openatelier/protocol';
import { readSignedIndex, type SignedIndexReading } from '@openatelier/host-core/release-signing';
import { compareVersions, parseVersion } from '@openatelier/sdk';
import type { GitHubRelease, ReleaseStore } from './github-releases.ts';
import { parseJsonOrUndefined } from './json-file.ts';
import { type PluginCandidate, pluginEntriesOf } from './plugin-entries.ts';
import {
  APP_ENTRY_FILE,
  appVersionOfTag,
  INDEX_FILE,
  INDEX_SIGNATURE_FILE,
  indexSequenceOfTag,
  indexTagOf,
  pluginOfTag,
  PUBLISHED_CHANNEL,
  WITHDRAWN_TAG_PREFIX,
} from './release-tags.ts';
import { FIELD_SEPARATOR, git, RECORD_SEPARATOR } from './repository-git.ts';

/** 一条已发布的软件 release 和它的 `app-entry.json`。 */
export interface PublishedApp {
  readonly release: GitHubRelease;
  readonly entry: AppEntry;
}

/** 一个撤回记号：被撤回的 tag、原因、打记号的时间。 */
export interface Withdrawal {
  readonly tag: string;
  readonly reason: string;
  readonly at: string;
}

const ANNOTATED_TAG = 'tag';

/**
 * 读全部已发布的软件 release 的 `app-entry.json`。附件缺了、不合 schema、写的版本或 tag 跟 release 对不上，都直接
 * 失败：总清单是给装好的软件用的，不能悄悄少一版。
 * @throws 有一条读不出、对不上时
 */
export async function readPublishedApps(
  store: ReleaseStore,
  releases: readonly GitHubRelease[],
): Promise<PublishedApp[]> {
  const appReleases = releases.filter(
    (release) => !release.isDraft && appVersionOfTag(release.tag) !== undefined,
  );
  return Promise.all(
    appReleases.map(async (release) => {
      const hasEntry = release.assets.some((asset) => asset.name === APP_ENTRY_FILE);
      if (!hasEntry) {
        throw new Error(`软件 release ${release.tag} 没有 ${APP_ENTRY_FILE}`);
      }
      const bytes = await store.downloadAsset(release.tag, APP_ENTRY_FILE);
      const parsed = appEntrySchema.safeParse(parseJsonOrUndefined(bytes));
      if (!parsed.success) {
        throw new Error(`软件 release ${release.tag} 的 ${APP_ENTRY_FILE} 格式不对`);
      }
      const entry = parsed.data;
      if (entry.tag !== release.tag || entry.version !== appVersionOfTag(release.tag)) {
        throw new Error(
          `软件 release ${release.tag} 的 ${APP_ENTRY_FILE} 写的是 ${entry.tag}（${entry.version}），对不上`,
        );
      }
      return { release, entry };
    }),
  );
}

/**
 * 读 git 里的撤回记号 `withdrawn/<tag>`：必须是附注 tag，说明就是原因，打 tag 的时间就是撤回时间。
 * @throws 有轻量 tag、或者说明是空的时候
 */
export function readWithdrawals(repository: string): Withdrawal[] {
  const format = [
    '%(refname:strip=2)',
    '%(objecttype)',
    '%(taggerdate:iso-strict)',
    '%(contents:subject)',
    `%(contents:body)${RECORD_SEPARATOR}`,
  ].join(FIELD_SEPARATOR);
  const output = git(repository, [
    'for-each-ref',
    `--format=${format}`,
    `refs/tags/${WITHDRAWN_TAG_PREFIX}`,
  ]);
  return output
    .split(RECORD_SEPARATOR)
    .map((record) => record.trim())
    .filter((record) => record !== '')
    .map((record) => {
      const [name = '', objectType = '', at = '', subject = '', body = ''] =
        record.split(FIELD_SEPARATOR);
      // 只取说明的标题和正文：签名 tag（git tag -s）的 PGP 签名不进原因
      const reason = [subject, body.trim()].filter((part) => part !== '').join('\n');
      if (objectType !== ANNOTATED_TAG || reason === '') {
        throw new Error(`撤回记号 ${name} 要是附注 tag，说明写撤回的原因`);
      }
      return { tag: name.slice(WITHDRAWN_TAG_PREFIX.length), reason, at };
    });
}

/**
 * 软件的撤回记号：按版本号。插件的记号（`plugin-` 开头）不在这里，见 {@link withdrawnPluginsOf}。
 * @throws 有一个记号既不是插件的、又不指向已发布的软件 release 时
 */
function withdrawnVersionsOf(
  apps: readonly AppEntry[],
  withdrawals: readonly Withdrawal[],
): Map<string, Withdrawal> {
  const published = new Set(apps.map((entry) => entry.tag));
  const withdrawn = new Map<string, Withdrawal>();
  for (const withdrawal of withdrawals) {
    if (pluginOfTag(withdrawal.tag) !== undefined) {
      continue;
    }
    const version = appVersionOfTag(withdrawal.tag);
    if (version === undefined || !published.has(withdrawal.tag)) {
      throw new Error(
        `撤回记号 ${WITHDRAWN_TAG_PREFIX}${withdrawal.tag} 指向的不是已发布的软件 release，也不是插件 release`,
      );
    }
    withdrawn.set(version, withdrawal);
  }
  return withdrawn;
}

/**
 * 插件的撤回记号，按插件 id 分、版本从低到高（需求 0247，设计第 10.8 节）。不要求 release 还在：每个插件只留 10 条
 * release，旧的删了记号还留着，装着那一版的人照样要看到「已撤回」。记号只有撤回命令打得出来，打的时候核过 release。
 */
function withdrawnPluginsOf(
  withdrawals: readonly Withdrawal[],
): Record<string, { version: string; reason: string; at: string }[]> {
  const records = withdrawals.flatMap((withdrawal) => {
    const plugin = pluginOfTag(withdrawal.tag);
    return plugin === undefined
      ? []
      : [{ id: plugin.id, version: plugin.version, reason: withdrawal.reason, at: withdrawal.at }];
  });
  const ids = [...new Set(records.map((record) => record.id))];
  return Object.fromEntries(
    ids.map((id) => [
      id,
      records
        .filter((record) => record.id === id)
        .map(({ version, reason, at }) => ({ version, reason, at }))
        .toSorted((left, right) => compareVersions(left.version, right.version)),
    ]),
  );
}

/** 没撤回的 beta 版本。 */
function availableBetaApps(
  apps: readonly AppEntry[],
  withdrawals: readonly Withdrawal[],
): AppEntry[] {
  const withdrawn = withdrawnVersionsOf(apps, withdrawals);
  return apps
    .filter((entry) => parseVersion(entry.version).channel === PUBLISHED_CHANNEL)
    .filter((entry) => !withdrawn.has(entry.version));
}

/** 没撤回的 beta 版本里最高的那一版；一个都没有是 undefined。 */
export function latestAvailableBeta(
  apps: readonly AppEntry[],
  withdrawals: readonly Withdrawal[],
): AppEntry | undefined {
  return availableBetaApps(apps, withdrawals).toSorted((left, right) =>
    compareVersions(right.version, left.version),
  )[0];
}

/**
 * 撤回软件的 `tag` 那一版以后会掉出总清单的插件（需求 0268，0263 审核 S8）：按没撤回的 beta 软件版本重算插件条目（跟
 * {@link composeIndex} 一样的算法），撤回前在、撤回后不在的。撤回命令打记号之前先问它。
 * @throws 撤回记号指向的不是已发布的软件 release 时
 */
export function pluginsDroppedByWithdrawing(input: {
  readonly apps: readonly AppEntry[];
  readonly plugins: readonly PluginCandidate[];
  readonly withdrawals: readonly Withdrawal[];
  readonly tag: string;
}): PluginCandidate[] {
  const listedWith = (withdrawals: readonly Withdrawal[]): Set<string> =>
    new Set(
      Object.keys(
        pluginEntriesOf({
          candidates: input.plugins,
          apps: availableBetaApps(input.apps, withdrawals),
        }),
      ),
    );
  const before = listedWith(input.withdrawals);
  const after = listedWith([...input.withdrawals, { tag: input.tag, reason: '', at: '' }]);
  return input.plugins.filter(({ manifest }) => before.has(manifest.id) && !after.has(manifest.id));
}

/**
 * 按已发布的软件条目、每个插件这次的那一版和撤回记号算出一份总清单。插件条目的 `minApp` 按没撤回的 beta 软件版本算（需求
 * 0249）；插件的撤回记录写进 `withdrawn.plugins`；只发 beta，`release` 是 null。
 * @throws 撤回记号指向的不是已发布的软件 release 时
 */
export function composeIndex(input: {
  readonly apps: readonly AppEntry[];
  /** 每个插件这次的那一版（`plugin-entries.ts` 的 `readPublishedPlugins`，dry-run 时再换上待发布的）。 */
  readonly plugins: readonly PluginCandidate[];
  readonly withdrawals: readonly Withdrawal[];
  readonly sequence: number;
  readonly generatedAt: string;
  readonly repository: string;
}): ReleaseIndex {
  const withdrawn = withdrawnVersionsOf(input.apps, input.withdrawals);
  const withdrawnApps = [...withdrawn.entries()]
    .map(([version, withdrawal]) => ({ version, reason: withdrawal.reason, at: withdrawal.at }))
    .toSorted((left, right) => compareVersions(left.version, right.version));
  return {
    format: RELEASE_INDEX_FORMAT,
    sequence: input.sequence,
    generatedAt: input.generatedAt,
    repository: input.repository,
    app: { beta: latestAvailableBeta(input.apps, input.withdrawals) ?? null, release: null },
    plugins: pluginEntriesOf({
      candidates: input.plugins,
      apps: availableBetaApps(input.apps, input.withdrawals),
    }),
    withdrawn: { app: withdrawnApps, plugins: withdrawnPluginsOf(input.withdrawals) },
  };
}

function withoutSequenceAndTime(index: ReleaseIndex): ReleaseIndex {
  return { ...index, sequence: 1, generatedAt: '' };
}

/** 两份总清单除了序号和生成时间以外一样不一样（不看键的顺序）。 */
export function hasSameContent(left: ReleaseIndex, right: ReleaseIndex): boolean {
  return isDeepStrictEqual(withoutSequenceAndTime(left), withoutSequenceAndTime(right));
}

/** 下一份总清单的序号：现存 `index-<n>`（含草稿）里最大的 n 加 1，只增不减。 */
export function nextIndexSequence(releases: readonly GitHubRelease[]): number {
  const sequences = releases
    .map((release) => indexSequenceOfTag(release.tag))
    .filter((sequence) => sequence !== undefined);
  return Math.max(0, ...sequences) + 1;
}

/**
 * 读线上最新的那份总清单（已发布的 `index-<n>` 里 n 最大的）并核签名。没有、附件缺、签名核不过都不抛错，
 * 给出原因：plan 拿它只是判断要不要重发，刚换过钥匙时核不过正该重发。
 */
export async function readLatestIndex(input: {
  readonly store: ReleaseStore;
  readonly releases: readonly GitHubRelease[];
  /** 软件认的那一把清单公钥。 */
  readonly publicKey: string;
  readonly repository: string;
}): Promise<SignedIndexReading> {
  const published = input.releases
    .filter((release) => !release.isDraft)
    .map((release) => indexSequenceOfTag(release.tag))
    .filter((sequence) => sequence !== undefined);
  // 跟 host 核清单共用 SignedIndexReading，失败得带 kind；流水线只看 problem，这里一律标 invalid，不跟 host 的种类对齐
  if (published.length === 0) {
    return { ok: false, kind: 'invalid', problem: '还没有发过总清单' };
  }
  const tag = indexTagOf(Math.max(...published));
  const release = input.releases.find((candidate) => candidate.tag === tag);
  const names = new Set(release?.assets.map((asset) => asset.name));
  if (!names.has(INDEX_FILE) || !names.has(INDEX_SIGNATURE_FILE)) {
    return { ok: false, kind: 'invalid', problem: `${tag} 的附件不齐` };
  }
  const [indexBytes, signatureBytes] = await Promise.all([
    input.store.downloadAsset(tag, INDEX_FILE),
    input.store.downloadAsset(tag, INDEX_SIGNATURE_FILE),
  ]);
  return readSignedIndex({
    indexBytes,
    signatureBytes,
    publicKey: input.publicKey,
    repository: input.repository,
  });
}
