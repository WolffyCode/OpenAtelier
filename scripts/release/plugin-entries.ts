/**
 * 总清单里的插件条目（需求 0249，方案第 5 节第 2 处，设计第 8.4、9 节）：每次重算总清单时，每个插件取已发布、没撤回、
 * 版本最高的那一版，从它的产物清单附件生成条目；`minApp` 按全部没撤回的软件版本两级算，`requires.plugins` 按同一次算出的
 * 条目推。坏一条只丢这一条（方案第 2.3 节）：读不出、算不出 `minApp`、硬依赖这次没人提供的插件，这次不进总清单、打一条
 * 日志，整份照样出，软件发版不因插件卡住。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  type AppEntry,
  type PluginApiRange,
  type PluginEntry,
  type ProductManifest,
  productManifestSchema,
} from '@openatelier/protocol';
import { compareVersions, parseVersion } from '@openatelier/sdk';
import {
  type AttachmentInfo,
  type OfferedPlugin,
  pluginEntryDraftOf,
  providesOf,
  unmetRequirementsOf,
} from '../plugins/entry-draft.ts';
import type { GitHubRelease, ReleaseStore } from './github-releases.ts';
import { parseJsonOrUndefined } from './json-file.ts';
import type { CheckedPluginPackage } from './plugin-release.ts';
import type { Withdrawal } from './release-index.ts';
import {
  pluginManifestNameOf,
  pluginOfTag,
  pluginPackageNameOf,
  PUBLISHED_CHANNEL,
} from './release-tags.ts';

/** 一个插件这次拿来生成条目的那一版：产物清单、包的附件信息、发布时间。 */
export interface PluginCandidate {
  readonly manifest: ProductManifest;
  readonly attachment: AttachmentInfo;
  readonly publishedAt: string;
}

/** 总清单 `plugins.<id>`：每个通道一条，只发 beta，`release` 是 null。 */
export interface PluginChannels {
  readonly beta: PluginEntry;
  readonly release: null;
}

/** GitHub 附件的 `digest`：`sha256:<小写十六进制>`。 */
const SHA256_DIGEST = /^sha256:([0-9a-f]{64})$/;

interface PluginRelease {
  readonly id: string;
  readonly version: string;
  readonly release: GitHubRelease;
}

type CandidateReading = PluginCandidate | { readonly problem: string };

/**
 * 包的附件信息。sha256 用 GitHub 上传时算的 `digest`（主对话 2026-12-11 定）：重算时只下小的产物清单，不下整包；开了
 * 「不可改 release」以后它跟附件一起锁死。没有包、没有 digest、也没有产物清单附件，回一句为什么。
 */
function attachmentOf(published: PluginRelease): AttachmentInfo | { readonly problem: string } {
  const { id, version, release } = published;
  const packageName = pluginPackageNameOf(id, version);
  const manifestName = pluginManifestNameOf(id, version);
  const packageAsset = release.assets.find((asset) => asset.name === packageName);
  const sha256 = SHA256_DIGEST.exec(packageAsset?.digest ?? '')?.[1];
  if (packageAsset === undefined || sha256 === undefined) {
    return { problem: `没有 ${packageName}，或者 GitHub 没给它 sha256 的 digest` };
  }
  if (!release.assets.some((asset) => asset.name === manifestName)) {
    return { problem: `没有 ${manifestName}` };
  }
  return { name: packageName, size: packageAsset.size, sha256 };
}

/**
 * 一条插件 release 的产物清单和包的附件信息。
 * @throws 下载失败时（网络问题不算这一条坏，整份失败，下次重算再来）
 */
async function candidateOf(
  store: ReleaseStore,
  published: PluginRelease,
): Promise<CandidateReading> {
  const { id, version, release } = published;
  const attachment = attachmentOf(published);
  if ('problem' in attachment) {
    return attachment;
  }
  if (release.publishedAt === null) {
    return { problem: 'GitHub 没给发布时间' };
  }
  const manifestName = pluginManifestNameOf(id, version);
  const bytes = await store.downloadAsset(release.tag, manifestName);
  const parsed = productManifestSchema.safeParse(parseJsonOrUndefined(bytes));
  if (!parsed.success) {
    return { problem: `${manifestName} 不是产物清单` };
  }
  const manifest = parsed.data;
  if (manifest.id !== id || manifest.version !== version) {
    return { problem: `${manifestName} 写的是 ${manifest.id} ${manifest.version}，跟 tag 对不上` };
  }
  return { manifest, attachment, publishedAt: release.publishedAt };
}

/**
 * 每个插件已发布、没撤回、版本最高的那一版 beta（撤回以后自然回到前一个没撤回的，全撤回就没有这个插件）。那一版读不出就
 * 这次不放这个插件、打日志，不退到更旧的：总清单写的是「这个插件最新的是哪一版」，退过去会让人以为没有新版。
 * @throws 下载附件失败时
 */
export async function readPublishedPlugins(input: {
  readonly store: ReleaseStore;
  readonly releases: readonly GitHubRelease[];
  /** 撤回记号（软件的、插件的都在里面，这里只看插件的）。 */
  readonly withdrawals: readonly Withdrawal[];
}): Promise<PluginCandidate[]> {
  const withdrawnTags = new Set(input.withdrawals.map((withdrawal) => withdrawal.tag));
  const available = input.releases.flatMap((release) => {
    const plugin = pluginOfTag(release.tag);
    const isAvailable =
      plugin !== undefined &&
      !release.isDraft &&
      !withdrawnTags.has(release.tag) &&
      parseVersion(plugin.version).channel === PUBLISHED_CHANNEL;
    return isAvailable ? [{ ...plugin, release }] : [];
  });
  const latestReleases = [...new Set(available.map((release) => release.id))]
    .toSorted()
    .flatMap((id) => {
      const newestFirst = available
        .filter((release) => release.id === id)
        .toSorted((left, right) => compareVersions(right.version, left.version));
      return newestFirst.slice(0, 1);
    });
  const readings = await Promise.all(
    latestReleases.map(async (published) => ({
      published,
      reading: await candidateOf(input.store, published),
    })),
  );
  return readings.flatMap(({ published, reading }) => {
    if ('problem' in reading) {
      console.log(`插件 ${published.release.tag} 这次不进总清单：${reading.problem}`);
      return [];
    }
    return [reading];
  });
}

/** dry-run 时这次还没发布的一个插件：包和产物清单都是签名 job 交来、核过的，附件信息从包本身算。 */
export function pendingPluginOf(
  checked: CheckedPluginPackage,
  publishedAt: string,
): PluginCandidate {
  const bytes = readFileSync(checked.file);
  return {
    manifest: productManifestSchema.parse(JSON.parse(checked.manifestBytes.toString('utf8'))),
    attachment: {
      name: basename(checked.file),
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
    publishedAt,
  };
}

// 插件要这一边（level 是 undefined 就是不用这一边）：软件这一边得有范围、并且要的级别落在里面
function isLevelSupported(range: PluginApiRange | undefined, level: number | undefined): boolean {
  if (level === undefined) {
    return true;
  }
  return range !== undefined && range.minLevel <= level && level <= range.level;
}

/**
 * 软件这一版两边的接口级别够不够插件用（设计第 8.4 节）：要 `page` 的看 `pluginApi`，要 `host` 的看 `hostPluginApi`。0249 以前
 * 发的软件版本没有 `hostPluginApi`，按字段在不在直接算出来就是装不了要 `host` 的插件。算 `minApp`、挑进安装包的插件版本（需求
 * 0268）都用它。
 */
export function supportsPluginApi(
  app: Pick<AppEntry, 'pluginApi' | 'hostPluginApi'>,
  pluginApi: ProductManifest['pluginApi'],
): boolean {
  return (
    isLevelSupported(app.pluginApi, pluginApi.page) &&
    isLevelSupported(app.hostPluginApi, pluginApi.host)
  );
}

/** 两边接口级别都够的最早一版软件；都不够是 undefined。 */
function minAppOf(
  pluginApi: ProductManifest['pluginApi'],
  appsOldestFirst: readonly AppEntry[],
): string | undefined {
  return appsOldestFirst.find((app) => supportsPluginApi(app, pluginApi))?.version;
}

interface ListedCandidate extends PluginCandidate {
  readonly minApp: string;
}

function offeredOf(candidates: readonly ListedCandidate[]): Map<string, OfferedPlugin> {
  return new Map(
    candidates.map((candidate) => [
      candidate.manifest.id,
      { version: candidate.manifest.version, provides: providesOf(candidate.manifest) },
    ]),
  );
}

/** 硬依赖都有人提供的那些；丢掉一个可能让依赖它的也缺了提供方，所以一直丢到没有再要丢的。 */
function withHardRequirementsMet(candidates: readonly ListedCandidate[]): ListedCandidate[] {
  const offered = offeredOf(candidates);
  const kept = candidates.filter((candidate) => {
    const unmet = unmetRequirementsOf({ manifest: candidate.manifest, offered });
    if (unmet.length > 0) {
      const { id, version } = candidate.manifest;
      console.log(`插件 ${id} ${version} 这次不进总清单：${unmet.join('；')}`);
    }
    return unmet.length === 0;
  });
  return kept.length === candidates.length ? kept : withHardRequirementsMet(kept);
}

/**
 * 按每个插件这次的那一版和全部没撤回的软件版本，算出总清单的 `plugins`。
 */
export function pluginEntriesOf(input: {
  readonly candidates: readonly PluginCandidate[];
  /** 同一通道里没撤回的软件版本。 */
  readonly apps: readonly AppEntry[];
}): Record<string, PluginChannels> {
  const appsOldestFirst = input.apps.toSorted((left, right) =>
    compareVersions(left.version, right.version),
  );
  const withMinApp = input.candidates.flatMap((candidate) => {
    const minApp = minAppOf(candidate.manifest.pluginApi, appsOldestFirst);
    if (minApp === undefined) {
      const { id, version } = candidate.manifest;
      console.log(`插件 ${id} ${version} 这次不进总清单：没有哪个没撤回的软件版本两边接口级别都够`);
      return [];
    }
    return [{ ...candidate, minApp }];
  });
  const listed = withHardRequirementsMet(withMinApp);
  const offered = offeredOf(listed);
  return Object.fromEntries(
    listed.map((candidate) => [
      candidate.manifest.id,
      {
        beta: { ...pluginEntryDraftOf({ ...candidate, offered }), minApp: candidate.minApp },
        release: null,
      },
    ]),
  );
}
