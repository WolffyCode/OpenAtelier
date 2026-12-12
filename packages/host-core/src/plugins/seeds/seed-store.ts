import type { DisplayText, PluginId, ProductManifest, SeedPlugin } from '@openatelier/protocol';
import { compareVersions } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { messageOf } from '../../remote/errors.ts';
import { capabilityFingerprintOf } from '../market/confirm-cards.ts';
import { pluginApiProblemOf, type PackageExpectation } from '../package/verify-plugin.ts';
import type { PluginDataLocators } from '../store/disk-effects.ts';
import type { InstalledPlugin, InstalledVersion, StoreEvent } from '../store/installed-record.ts';
import type { PluginStore } from '../store/plugin-store.ts';
import type { BundledSeeds } from './bundled-seeds.ts';

/**
 * 种子跟装着的比出来要做什么（业务机制第 6.4 节，需求 0268）：
 * - `install`：没装过（第一次打开、多了一个系统插件），装自带的；
 * - `replace-newer`：种子变了、自带的比现在用的新、又不是跳过的那一版，换上；
 * - `replace-incompatible`：现在用的跟这个软件不兼容了，换上自带的；
 * - `restore`：现在用的就是种子这一版、版本目录却不在（退到自带的先写了记录、放目录之前崩了，或者那一刻种子读不出），照种子
 *   放回目录，记录不动；
 * - `see`：不换，记下这台机器见到的自带的那一版；
 * - `keep`：什么都不做（种子跟上次见到的一样，或者这个 id 不是系统插件）。
 */
export type SeedAction =
  'install' | 'replace-newer' | 'replace-incompatible' | 'restore' | 'see' | 'keep';

/** 启动时换上了自带的那一版的一个插件（出「软件带来了…已经换上」的提示）。 */
export interface AppliedSeed {
  readonly id: PluginId;
  readonly name: DisplayText;
  readonly version: string;
  readonly reason: 'newer' | 'incompatible';
}

/** 按种子比一遍的结果：换上了哪些（提示用）。 */
export interface SeedingReport {
  readonly applied: readonly AppliedSeed[];
}

/** 按种子比一遍要的东西。 */
interface SeedingInput {
  readonly store: PluginStore;
  readonly seeds: BundledSeeds;
  /** 软件两侧的插件接口级别范围：现在用的那一版兼不兼容看它。 */
  readonly pluginApi: PackageExpectation['pluginApi'];
  readonly dataLocators: PluginDataLocators;
  readonly logger: Pick<Logger, 'info' | 'warn'>;
}

// 现在用的就是种子这一版：目录不在就补，见过就不动，没见过就记下
function sameVersionActionOf(isSeenBefore: boolean, isCurrentPlaced: boolean): SeedAction {
  if (!isCurrentPlaced) {
    return 'restore';
  }
  return isSeenBefore ? 'keep' : 'see';
}

/**
 * 一个种子跟装着的这个插件比出来要做什么（见 {@link SeedAction}）。兼容性每次启动都看：软件换了、种子没换时，原来用的也可能
 * 不兼容了。种子变了才比新旧：你点了「回到上一个版本」换下自带的，下次启动不会又被换回来；种子正好是跳过的那一版也不换。
 */
export function seedActionOf(input: {
  readonly plugin: InstalledPlugin | undefined;
  readonly seed: SeedPlugin;
  readonly isCurrentCompatible: boolean;
  /** 现在用的这一版的版本目录在不在。 */
  readonly isCurrentPlaced: boolean;
}): SeedAction {
  const { plugin, seed } = input;
  if (plugin === undefined) {
    return 'install';
  }
  if (plugin.kind !== 'system') {
    return 'keep';
  }
  const isSeenBefore = plugin.bundled?.version === seed.version;
  if (plugin.current.version === seed.version) {
    return sameVersionActionOf(isSeenBefore, input.isCurrentPlaced);
  }
  if (!input.isCurrentCompatible) {
    return 'replace-incompatible';
  }
  if (isSeenBefore) {
    return 'keep';
  }
  const isNewer = compareVersions(seed.version, plugin.current.version) > 0;
  const isSkipped = plugin.skipped === seed.version;
  return isNewer && !isSkipped ? 'replace-newer' : 'see';
}

// 系统插件确认能力不出卡：按它自己的能力算指纹记下（启动时没有别的插件的全貌，口子那几行按空的算）
function versionRecordOf(manifest: ProductManifest): InstalledVersion {
  const record: InstalledVersion = {
    version: manifest.version,
    fingerprint: manifest.fingerprint,
    isProven: false,
    name: manifest.name,
    confirmedCapabilities: capabilityFingerprintOf(manifest, []),
  };
  return manifest.icon === undefined ? record : { ...record, icon: manifest.icon };
}

function placedEventOf(manifest: ProductManifest, plugin: InstalledPlugin | undefined): StoreEvent {
  const record = versionRecordOf(manifest);
  const isDowngrade =
    plugin !== undefined && compareVersions(manifest.version, plugin.current.version) < 0;
  return {
    type: 'placed',
    id: manifest.id,
    kind: 'system',
    origin: 'bundled',
    version: record.version,
    fingerprint: record.fingerprint,
    name: record.name,
    ...(record.icon === undefined ? {} : { icon: record.icon }),
    confirmedCapabilities: record.confirmedCapabilities,
    ...(isDowngrade ? { isDowngrade: true } : {}),
  };
}

async function isCompatible(
  input: SeedingInput,
  id: PluginId,
  plugin: InstalledPlugin | undefined,
): Promise<boolean> {
  if (plugin === undefined) {
    return true;
  }
  // 读不出清单（目录坏了）不算不兼容：加载前核会把它当文件坏了处理
  const manifest = await input.store.manifestOf(id, plugin.current.version);
  return (
    manifest === undefined || pluginApiProblemOf(manifest.pluginApi, input.pluginApi) === undefined
  );
}

// 现在用的、上一个正好是种子这一份，记下它就行，不用拆包
function knownRecordOf(
  plugin: InstalledPlugin | undefined,
  seed: SeedPlugin,
): InstalledVersion | undefined {
  return [plugin?.current, plugin?.previous].find(
    (version) => version?.version === seed.version && version.fingerprint === seed.file.fingerprint,
  );
}

/** 记下自带的那一版要的记录：插件仓里有这一份就用现成的，没有就拆包看它的产物清单；核不过是 undefined。 */
async function bundledRecordOf(
  input: SeedingInput,
  plugin: InstalledPlugin | undefined,
  seed: SeedPlugin,
): Promise<InstalledVersion | undefined> {
  const known = knownRecordOf(plugin, seed);
  if (known !== undefined) {
    return known;
  }
  const inspected = await input.seeds.inspect(input.store, seed);
  if (!inspected.ok) {
    input.logger.warn(
      '插件 %s 自带的 %s 核不过：%s',
      seed.id,
      seed.version,
      inspected.problem.code,
    );
    return undefined;
  }
  return versionRecordOf(inspected.manifest);
}

// 现在用的就是种子这一版、目录不在：照种子放回来（同一份已经在不算错），没见过的话顺带记下自带的那一版
async function restoreDirectory(
  input: SeedingInput,
  plugin: InstalledPlugin | undefined,
  seed: SeedPlugin,
): Promise<void> {
  const placed = await input.seeds.place(input.store, seed);
  if (!placed.ok) {
    input.logger.warn(
      '插件 %s 自带的 %s 核不过，补不回来：%s',
      seed.id,
      seed.version,
      placed.problem.code,
    );
    return;
  }
  input.logger.info('插件 %s 现在用的 %s 目录不在，从安装包补上了', seed.id, seed.version);
  if (plugin !== undefined && plugin.bundled?.version !== seed.version) {
    const bundled = { ...plugin.current };
    await input.store.apply([{ type: 'bundled-seen', id: seed.id, bundled }], input.dataLocators);
  }
}

/** 按一个种子做：返回换上了的那一条（提示用）。 */
async function applySeed(input: SeedingInput, seed: SeedPlugin): Promise<AppliedSeed | undefined> {
  const { store, seeds } = input;
  const plugin = (await store.read()).state.plugins[seed.id];
  const action = seedActionOf({
    plugin,
    seed,
    isCurrentCompatible: await isCompatible(input, seed.id, plugin),
    isCurrentPlaced:
      plugin === undefined || (await store.hasVersion(seed.id, plugin.current.version)),
  });
  if (action === 'keep') {
    return undefined;
  }
  if (action === 'restore') {
    await restoreDirectory(input, plugin, seed);
    return undefined;
  }
  if (action === 'see') {
    const bundled = await bundledRecordOf(input, plugin, seed);
    if (bundled !== undefined) {
      await store.apply([{ type: 'bundled-seen', id: seed.id, bundled }], input.dataLocators);
    }
    return undefined;
  }
  const placed = await seeds.place(store, seed);
  if (!placed.ok) {
    input.logger.warn(
      '插件 %s 自带的 %s 核不过，这次不装：%s',
      seed.id,
      seed.version,
      placed.problem.code,
    );
    return undefined;
  }
  await store.apply([placedEventOf(placed.manifest, plugin)], input.dataLocators);
  input.logger.info('插件 %s 装上了软件自带的 %s', seed.id, seed.version);
  if (action === 'install') {
    return undefined;
  }
  const reason = action === 'replace-newer' ? 'newer' : 'incompatible';
  return { id: seed.id, name: placed.manifest.name, version: seed.version, reason };
}

/**
 * host 启动时按安装包的种子整理插件仓（需求 0268，`preparePluginStore` 里、移除没列的系统插件之前）：种子清单核不过一个都不装；
 * 每个种子照 {@link seedActionOf} 做，坏一个（包核不过、读写盘出错）只跳过它、记一条警告，不挡 host 起来。装到一半强杀的，
 * 下次启动比出来还是没装，照样补上。
 */
export async function seedPluginStore(input: SeedingInput): Promise<SeedingReport> {
  const reading = await input.seeds.read();
  if (!reading.ok) {
    input.logger.warn('这次不装安装包带的插件：%s', reading.problem);
    return { applied: [] };
  }
  const applied: AppliedSeed[] = [];
  for (const seed of reading.seeds.plugins) {
    try {
      const result = await applySeed(input, seed);
      if (result !== undefined) {
        applied.push(result);
      }
    } catch (error) {
      input.logger.warn('插件 %s 自带的 %s 没装上：%s', seed.id, seed.version, messageOf(error));
    }
  }
  return { applied };
}
