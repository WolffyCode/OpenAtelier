import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ANY_PLATFORM,
  SEEDS_FILE,
  SEEDS_SIGNATURE_FILE,
  seedsSchema,
  type PluginDiagnosticInfo,
  type PluginId,
  type PluginKind,
  type ProductManifest,
  type SeedPlugin,
  type Seeds,
  type UiRole,
  UI_ROLES,
} from '@openatelier/protocol';
import type { Logger } from 'cordis';
import { systemErrorCodeOf } from '../../fs/fs-errors.ts';
import { messageOf } from '../../remote/errors.ts';
import { isSignedBy, signatureOf } from '../../updates/release-signing.ts';
import { type FetchedPlugin, verifyUnpackedPlugin } from '../market/fetch-verified.ts';
import { type PackageExpectation, unpackPluginPackage } from '../package/plugin-package.ts';
import { readPackageManifest } from '../package/unpack-plugin.ts';
import type { BundledPlacer, PluginStore } from '../store/plugin-store.ts';

/** 读安装包里的种子要的东西。 */
export interface BundledSeedsOptions {
  /** 种子目录（主进程交来的 `OPENATELIER_SEEDS_DIRECTORY`）：`seeds.json`、`seeds.sig` 和各插件包。 */
  readonly directory: string;
  /** 软件认的清单公钥：核 `seeds.sig`、核包的签名都用它（`app.json` 的那一把）。 */
  readonly publicKey: string;
  /** 软件两侧的插件接口级别范围。 */
  readonly pluginApi: PackageExpectation['pluginApi'];
  /** 这台主机的平台（`darwin-arm64` 这种）。 */
  readonly platform: string;
  readonly logger: Pick<Logger, 'warn'>;
}

/** 拆种子要的那一点插件仓：暂存目录在哪、建好它。 */
type UnpackTarget = Pick<PluginStore, 'ensureStaging' | 'paths'>;

/** 读种子清单的结果：核过签名的 `seeds.json`；读不出、签名不对、格式不对时一个都不装，`problem` 写原因。 */
export type SeedsReading =
  { readonly ok: true; readonly seeds: Seeds } | { readonly ok: false; readonly problem: string };

/** 放一个种子的结果：放进去了（或者同一份已经在）给出产物清单和种类；没过给出诊断。 */
export type PlacedSeed =
  | { readonly ok: true; readonly manifest: ProductManifest; readonly kind: PluginKind }
  | { readonly ok: false; readonly problem: PluginDiagnosticInfo };

const MISSING_FILE = 'ENOENT';

function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    // 不是 JSON：当格式不对，下面的 schema 会报
    return undefined;
  }
}

/**
 * 读一个种子目录的种子清单、用 `publicKey` 核签名、核格式（host 启动装种子、打包检查都用这一份，核法只在这里）。
 * 读不出、签名不对、格式不对都不抛，回原因。
 */
export async function readSeedsIn(
  options: Pick<BundledSeedsOptions, 'directory' | 'publicKey'>,
): Promise<SeedsReading> {
  let seedsBytes: Buffer;
  let signatureBytes: Buffer;
  try {
    seedsBytes = await readFile(join(options.directory, SEEDS_FILE));
    signatureBytes = await readFile(join(options.directory, SEEDS_SIGNATURE_FILE));
  } catch (error) {
    const isMissing = systemErrorCodeOf(error) === MISSING_FILE;
    return { ok: false, problem: isMissing ? '安装包里没有种子清单或它的签名' : messageOf(error) };
  }
  const signature = signatureOf(signatureBytes);
  if (signature === undefined || !isSignedBy(seedsBytes, signature, options.publicKey)) {
    return { ok: false, problem: '种子清单的签名核不过' };
  }
  const parsed = seedsSchema.safeParse(parseJson(seedsBytes));
  if (!parsed.success) {
    return { ok: false, problem: '种子清单的格式不认识' };
  }
  return { ok: true, seeds: parsed.data };
}

/**
 * 安装包带的插件包（需求 0268）：核过签名的种子清单（只读一次），按它把一个种子拆进 `staging/`、五关校验、放进插件仓。
 * 「列为 system」看种子清单那一条，跟在线装看总清单条目是同一个口径（`verifyPluginPackage`），不另写校验。
 */
export class BundledSeeds implements BundledPlacer {
  private readonly options: BundledSeedsOptions;
  private reading: Promise<SeedsReading> | undefined;
  private roles: Promise<readonly UiRole[]> | undefined;
  /** 每个种子核过没有（安装包里的东西不会变，结论记住）；核的时候抛错的不记。 */
  private readonly verdicts = new Map<PluginId, Promise<boolean>>();

  constructor(options: BundledSeedsOptions) {
    this.options = options;
  }

  /** 核过签名的种子清单；第一次调时读，之后都是这一份。 */
  read(): Promise<SeedsReading> {
    this.reading ??= readSeedsIn(this.options);
    return this.reading;
  }

  /**
   * 这个软件要哪些界面角色（版本组的 `requiredRoles`，需求 0279）：种子包产物清单里的 `uiRole`（只有系统插件能担），按 {@link UI_ROLES} 的顺序。
   * 第一次调时读，之后都是这一份。每个包先比 sha256（跟核过签名的种子清单对），再只读包里的 `plugin.json`：只用来算缺什么，
   * 不拿来装。种子清单读不出时是空的；一个包对不上、读不了只记一条警告、不算它。
   */
  requiredRoles(store: UnpackTarget): Promise<readonly UiRole[]> {
    this.roles ??= this.readRoles(store);
    return this.roles;
  }

  /**
   * 核得过的种子各是哪一版（插件列表的 `bundledVersion`，需求 0271）：每个包照「装回软件自带的」那样拆进暂存目录、五关校验，
   * 看完删掉。核不过、读不了的不算，只记一条警告：页面上就不给装回它（0289 发现种子包坏了还给「从安装包重新装」）。每个包核过、
   * 核不过的结论记住，安装包里的东西不会变；核的时候抛错（读不了包、建不了暂存目录）是一时的，不记，下次再核（0271 一审 S1）。
   * 种子清单读不出时是空的。
   */
  async verifiedVersions(store: UnpackTarget): Promise<ReadonlyMap<PluginId, string>> {
    const reading = await this.read();
    const versions = new Map<PluginId, string>();
    for (const seed of reading.ok ? reading.seeds.plugins : []) {
      if (await this.isUsable(store, seed)) {
        versions.set(seed.id, seed.version);
      }
    }
    return versions;
  }

  /** 种子清单里这个插件的那一条；清单读不出、没带它是 undefined。 */
  async seedOf(id: PluginId): Promise<SeedPlugin | undefined> {
    const reading = await this.read();
    return reading.ok ? reading.seeds.plugins.find((seed) => seed.id === id) : undefined;
  }

  /**
   * 把一个种子放进插件仓：拆包（先比 sha256）→ 五关校验 → `place`。同一份已经在算放好了；同一个版本号、内容不一样不换，回
   * `package-mismatch`。没过的、没用上的解开目录都删掉。
   * @throws 读不了包、写不了暂存目录、放不进插件仓时（系统错误原样抛出）
   */
  async place(
    store: Pick<PluginStore, 'ensureStaging' | 'paths' | 'place'>,
    seed: SeedPlugin,
  ): Promise<PlacedSeed> {
    const fetched = await this.unpack(store, seed);
    if (!fetched.ok) {
      return fetched;
    }
    const placed = await store.place(seed.id, seed.version, fetched.directory);
    if (placed !== 'placed') {
      await rm(fetched.directory, { recursive: true, force: true });
    }
    if (placed === 'conflict') {
      return { ok: false, problem: { code: 'package-mismatch', params: { field: 'fingerprint' } } };
    }
    return { ok: true, manifest: fetched.manifest, kind: fetched.kind };
  }

  /**
   * 只看一个种子的产物清单、不放进插件仓（记下自带的那一版要它的名字、图标）：照样拆包、五关校验，看完删掉解开的目录。
   * @throws 读不了包、写不了暂存目录时（系统错误原样抛出）
   */
  async inspect(store: UnpackTarget, seed: SeedPlugin): Promise<PlacedSeed> {
    const fetched = await this.unpack(store, seed);
    if (!fetched.ok) {
      return fetched;
    }
    await rm(fetched.directory, { recursive: true, force: true });
    return { ok: true, manifest: fetched.manifest, kind: fetched.kind };
  }

  /**
   * 退到自带的那一版（状态机的 `place-bundled`）：种子里有这一版就放进来。放不进来只记一条警告：加载前核会发现目录不在，
   * 这个插件这次就缺着，不挡住别的插件和 host。
   */
  async placeBundled(store: PluginStore, id: PluginId, version: string): Promise<void> {
    const seed = await this.seedOf(id);
    if (seed?.version !== version) {
      this.options.logger.warn('插件 %s 要退到自带的 %s，安装包里没有这一版', id, version);
      return;
    }
    try {
      const placed = await this.place(store, seed);
      if (!placed.ok) {
        this.options.logger.warn('插件 %s 自带的 %s 核不过：%s', id, version, placed.problem.code);
      }
    } catch (error) {
      this.options.logger.warn('插件 %s 自带的 %s 放不进插件仓：%s', id, version, messageOf(error));
    }
  }

  /**
   * 把一个种子拆进 `staging/`、五关校验（「装回软件自带的」出卡前也走这一步）：没过的解开目录已经删掉，过了的留给调用方放进来或删掉。
   * @throws 读不了包、写不了暂存目录时（系统错误原样抛出）
   */
  async unpack(store: UnpackTarget, seed: SeedPlugin): Promise<FetchedPlugin> {
    await store.ensureStaging();
    const unpacked = await unpackPluginPackage(
      join(this.options.directory, seed.file.name),
      store.paths.staging,
      { expectedSha256: seed.file.sha256 },
    );
    if (!unpacked.ok) {
      return unpacked;
    }
    const verified = await verifyUnpackedPlugin(unpacked, {
      publicKey: this.options.publicKey,
      pluginApi: this.options.pluginApi,
      listed: {
        id: seed.id,
        entry: { version: seed.version, kind: seed.kind, files: { [ANY_PLATFORM]: seed.file } },
        platform: this.options.platform,
      },
    });
    if (!verified.ok) {
      return verified;
    }
    return { ...verified, directory: unpacked.directory };
  }

  // 一个包核不过、读不了只算它这次不能装回，不挡插件列表；同一个包同时只核一遍
  private isUsable(store: UnpackTarget, seed: SeedPlugin): Promise<boolean> {
    const known = this.verdicts.get(seed.id);
    if (known !== undefined) {
      return known;
    }
    const verdict = this.inspect(store, seed).then(
      (inspected) => {
        if (!inspected.ok) {
          this.options.logger.warn(
            '种子 %s %s 核不过，不给装回：%s',
            seed.id,
            seed.version,
            inspected.problem.code,
          );
        }
        return inspected.ok;
      },
      (error: unknown) => {
        this.verdicts.delete(seed.id);
        this.options.logger.warn(
          '种子 %s %s 这次读不了，先不给装回、下次再核：%s',
          seed.id,
          seed.version,
          messageOf(error),
        );
        return false;
      },
    );
    this.verdicts.set(seed.id, verdict);
    return verdict;
  }

  // 读盘出错（暂存目录建不了这类）不让 host 起不来：记一条警告，当什么都不缺（一审 S3）
  private async readRoles(store: UnpackTarget): Promise<readonly UiRole[]> {
    const reading = await this.read();
    if (!reading.ok) {
      return [];
    }
    try {
      await store.ensureStaging();
    } catch (error) {
      this.options.logger.warn('算这个软件要哪些界面角色时建不了暂存目录：%s', messageOf(error));
      return [];
    }
    const roles = new Set<UiRole>();
    for (const seed of reading.seeds.plugins) {
      const role = await this.roleOf(store, seed);
      if (role !== undefined) {
        roles.add(role);
      }
    }
    return UI_ROLES.filter((role) => roles.has(role));
  }

  // 读不了、对不上的这一个不算：缺了它的角色，安全模式页最多少报一个「缺」，不挡启动
  private async roleOf(store: UnpackTarget, seed: SeedPlugin): Promise<UiRole | undefined> {
    try {
      const read = await readPackageManifest(
        join(this.options.directory, seed.file.name),
        store.paths.staging,
        seed.file.sha256,
      );
      if (!read.ok) {
        this.options.logger.warn(
          '种子 %s %s 读不出产物清单：%s',
          seed.id,
          seed.version,
          read.problem.code,
        );
        return undefined;
      }
      // 清单的规矩只许系统插件担角色，读到的 uiRole 一定是系统插件的
      return read.manifest.uiRole;
    } catch (error) {
      this.options.logger.warn('种子 %s %s 读不了：%s', seed.id, seed.version, messageOf(error));
      return undefined;
    }
  }
}
