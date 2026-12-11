import {
  type IndexStatus,
  type LatestPlugin,
  type PluginApiRange,
  type PluginDiagnosticInfo,
  type PluginEntry,
  pluginEntrySchema,
  pluginFileOf,
  type PluginId,
  pluginIdSchema,
  type ReleaseIndex,
} from '@openatelier/protocol';
import { compareVersions, isFullVersion, type ReleaseChannel } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import type { ReleaseIndexCheck, ReleaseIndexFeed } from '../../updates/release-index-feed.ts';
import type { CachedReleaseIndex, IndexFailureKind } from '../../updates/release-source.ts';
import type { InstalledState } from '../store/installed-record.ts';

type Capability = PluginEntry['capabilities'][number];

/** 总清单里每个插件按通道分的两格；alpha 没有总清单，读不到。 */
type IndexChannel = 'beta' | 'release';
const INDEX_CHANNELS: Readonly<Partial<Record<ReleaseChannel, IndexChannel>>> = {
  beta: 'beta',
  release: 'release',
};

const RISK_ORDER: readonly Capability['risk'][] = ['high', 'mid', 'low'];

/** 按这台主机算能不能装要的：软件版本、两边的插件接口级别范围、这台机器在 `files` 里的键。 */
export interface CatalogHost {
  readonly appVersion: string;
  readonly pluginApi: { readonly host: PluginApiRange; readonly page: PluginApiRange };
  readonly platform: string;
}

/** 算一版能不能装时要看的：这台主机、装着的、总清单里这个通道能拿到的各插件最新版。 */
interface InstallContext {
  readonly host: CatalogHost;
  readonly installed: InstalledState;
  readonly offered: ReadonlyMap<PluginId, PluginEntry>;
}

type Block = (entry: PluginEntry, context: InstallContext) => PluginDiagnosticInfo | undefined;

// 构建时的接口级别要落在本机这一边的范围里：比最老的还老要更新插件，比最新的还新要更新软件
const apiBlock: Block = (entry, { host }) => {
  for (const side of ['host', 'page'] as const) {
    const used = entry.pluginApi[side];
    const range = host.pluginApi[side];
    if (used !== undefined && used < range.minLevel) {
      return { code: 'api-too-old', params: { built: used, minimum: range.minLevel } };
    }
    if (used !== undefined && used > range.level) {
      return { code: 'api-too-new', params: { required: used, available: range.level } };
    }
  }
  return undefined;
};

const appBlock: Block = (entry, { host }) =>
  compareVersions(entry.minApp, host.appVersion) > 0
    ? { code: 'app-too-old', params: { minApp: entry.minApp } }
    : undefined;

const platformBlock: Block = (entry, { host }) =>
  pluginFileOf(entry, host.platform) === undefined
    ? { code: 'no-package-for-platform', params: { platform: host.platform } }
    : undefined;

// 硬依赖的系统插件：装着的够版本，或者总清单里有够版本的（确认卡上一起装），都算有
const systemPluginBlock: Block = (entry, { installed, offered }) => {
  for (const [id, required] of Object.entries(entry.requires.plugins)) {
    const candidates = [installed.plugins[id]?.current.version, offered.get(id)?.version];
    const isAvailable = candidates.some(
      (version) => version !== undefined && compareVersions(version, required.minVersion) >= 0,
    );
    if (!required.optional && !isAvailable) {
      return { code: 'missing-system-plugin', params: { id, minVersion: required.minVersion } };
    }
  }
  return undefined;
};

// 按「先更新插件、再更新软件、换平台、补系统插件」的顺序，报第一个挡住的
const BLOCKS: readonly Block[] = [apiBlock, appBlock, platformBlock, systemPluginBlock];

function byRisk(capabilities: readonly Capability[]): Capability[] {
  return capabilities.toSorted(
    (first, second) => RISK_ORDER.indexOf(first.risk) - RISK_ORDER.indexOf(second.risk),
  );
}

/**
 * 总清单里这一版放到这台主机上：能不能装、装不了的原因（设计第 14.4 节 `latest`）。能力按风险从高到低排。
 */
export function latestPluginOf(entry: PluginEntry, context: InstallContext): LatestPlugin {
  const blockedBy = BLOCKS.map((block) => block(entry, context)).find(
    (block) => block !== undefined,
  );
  const latest = {
    version: entry.version,
    publishedAt: entry.publishedAt,
    size: pluginFileOf(entry, context.host.platform)?.size ?? 0,
    minApp: entry.minApp,
    changes: entry.changes,
    capabilities: byRisk(entry.capabilities),
    isInstallable: blockedBy === undefined,
  };
  return blockedBy === undefined ? latest : { ...latest, blockedBy };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 一条条目读得懂：插件 id 合规、字段合 schema、两个版本号能比。读不懂的回 undefined。 */
function readEntry(id: string, value: unknown): PluginEntry | undefined {
  const parsed = pluginEntrySchema.safeParse(value);
  const isReadable =
    pluginIdSchema.safeParse(id).success &&
    parsed.success &&
    isFullVersion(parsed.data.version) &&
    isFullVersion(parsed.data.minApp);
  return isReadable ? parsed.data : undefined;
}

/**
 * 逐条读总清单里这个通道的插件条目（需求 0238、设计第 2.3 节）：读不懂的一条（外层不是两格、字段不对、`kind` 不认识）
 * 只跳过这一条、记一条警告，别的照用；这个通道是 null 的是没在这个通道发过，不算坏。
 */
function entriesOf(
  index: ReleaseIndex,
  channel: IndexChannel,
  logger: Pick<Logger, 'warn'>,
): Map<PluginId, PluginEntry> {
  const entries = new Map<PluginId, PluginEntry>();
  for (const [id, channels] of Object.entries(index.plugins)) {
    const value = isRecord(channels) ? channels[channel] : undefined;
    if (value === null) {
      continue;
    }
    const entry = readEntry(id, value);
    if (entry === undefined) {
      logger.warn('总清单（第 %d 份）里 %s 的条目这一版读不懂，跳过', index.sequence, id);
      continue;
    }
    entries.set(id, entry);
  }
  return entries;
}

/** 建检索要的东西。 */
export interface PluginCatalogOptions {
  /** 共用检查；开发版、alpha 没有，检索结果就一直是空的。 */
  readonly feed: ReleaseIndexFeed | undefined;
  readonly channel: ReleaseChannel;
  readonly host: CatalogHost;
  readonly logger: Pick<Logger, 'warn'>;
}

/**
 * 检索（设计第 10.3 节，需求 0244）：订共用检查，逐条读这个通道的插件条目，按这台主机算每个插件最新那一版能不能装、
 * 有没有新版本、现在用的撤没撤回，以及拉总清单的情况。拼成整条插件列表是 K9 的事，这里只出总清单这一半。
 * 离线时用共用检查存的上一份核过的总清单。
 */
export class PluginCatalog {
  readonly #options: PluginCatalogOptions;
  readonly #listeners = new Set<() => void>();
  readonly #disposers: (() => void)[] = [];
  #cached: CachedReleaseIndex | undefined;
  #entries = new Map<PluginId, PluginEntry>();
  #failure: IndexStatus['error'];

  constructor(options: PluginCatalogOptions) {
    this.#options = options;
  }

  /** 读共用检查现在手里的那份，之后跟着它变。没有共用检查时什么都不做。 */
  start(): void {
    const { feed } = this.#options;
    if (feed === undefined) {
      return;
    }
    this.#read(feed.latest());
    // 监听里不调 feed.check：它会等监听做完，两边互相等死（需求 0240）
    this.#disposers.push(
      feed.subscribe((check) => this.#onCheck(feed, check)),
      feed.onCheckingChange(() => this.#notify()),
    );
  }

  stop(): void {
    this.#disposers.splice(0).forEach((dispose) => dispose());
    this.#listeners.clear();
  }

  /** 有没有一份能用的总清单（这次拉到的，或者共用检查存的上一份）。启动时移除系统插件要它。 */
  hasUsableIndex(): boolean {
    return this.#cached !== undefined;
  }

  /**
   * 总清单里有没有这个插件（哪个通道、读不读得懂都算）。读不懂的那条也算有：那是这一版软件读不懂，不是它被撤下了，
   * 不能据此移除。两格都是 null 也算在：撤下一个插件要把它整个从 `plugins` 里拿掉（设计第 10.8 节「一个都不剩就整个拿掉」），
   * 这是跟流水线（K12、K16）的约定，流水线留空壳的话启动时不会移除它。
   */
  isListed(id: PluginId): boolean {
    return this.#cached !== undefined && Object.hasOwn(this.#cached.index.plugins, id);
  }

  /** 这个通道里读得懂的各插件最新一版。 */
  entries(): ReadonlyMap<PluginId, PluginEntry> {
    return this.#entries;
  }

  /** 拉总清单的情况（插件列表的 `index`）。 */
  indexStatus(): IndexStatus {
    const status = {
      fetchedAt: this.#cached?.checkedAt ?? null,
      sequence: this.#cached?.index.sequence ?? null,
      isChecking: this.#options.feed?.isChecking() ?? false,
    };
    return this.#failure === undefined ? status : { ...status, error: this.#failure };
  }

  /** 这个插件在总清单里最新那一版，按这台主机算好能不能装；总清单里没有它是 null。 */
  latestOf(id: PluginId, installed: InstalledState): LatestPlugin | null {
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      return null;
    }
    return latestPluginOf(entry, {
      host: this.#options.host,
      installed,
      offered: this.#entries,
    });
  }

  /** 总清单里有比现在用的新、又不是跳过的那一版。没装的不算。 */
  hasUpdate(id: PluginId, installed: InstalledState): boolean {
    const plugin = installed.plugins[id];
    const entry = this.#entries.get(id);
    if (plugin === undefined || entry === undefined || entry.version === plugin.skipped) {
      return false;
    }
    return compareVersions(entry.version, plugin.current.version) > 0;
  }

  /** 这一版撤回了没有（总清单顶层的 `withdrawn.plugins.<id>`）；没撤回是 undefined。 */
  withdrawalOf(id: PluginId, version: string): { reason: string; at: string } | undefined {
    const withdrawal = this.#cached?.index.withdrawn.plugins[id]?.find(
      (record) => record.version === version,
    );
    return withdrawal === undefined ? undefined : { reason: withdrawal.reason, at: withdrawal.at };
  }

  /** 检索的结果或拉总清单的情况变了就调；回取消的函数。 */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #onCheck(feed: ReleaseIndexFeed, check: ReleaseIndexCheck): void {
    const { result } = check;
    this.#failure = result.ok ? undefined : failureOf(result.kind, result.status);
    if (result.ok) {
      this.#read(feed.latest());
    }
    this.#notify();
  }

  // 同一份总清单只读一遍：条目不变，读不懂的那条也只记一次
  #read(cached: CachedReleaseIndex | undefined): void {
    const channel = INDEX_CHANNELS[this.#options.channel];
    if (cached === undefined || channel === undefined) {
      return;
    }
    const isSameIndex = cached.index.sequence === this.#cached?.index.sequence;
    if (!isSameIndex) {
      this.#entries = entriesOf(cached.index, channel, this.#options.logger);
    }
    this.#cached = cached;
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}

function failureOf(kind: IndexFailureKind, status: number | undefined): IndexStatus['error'] {
  return status === undefined ? { kind } : { kind, status };
}
