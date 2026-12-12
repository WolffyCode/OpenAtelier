/**
 * 发布流水线的 `seeds` 作业（需求 0268）：定这一版软件的安装包带哪几个插件包、带哪一版，写成 `seeds.json`、用清单私钥签成
 * `seeds.sig`，跟包一起交给 `build`。`build` 要装带安装脚本的依赖、拿着 Mac 签名证书，清单私钥不进那里，签在这个小作业里。
 * 只碰包的字节，不跑插件代码。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readSeedsIn } from '@openatelier/host-core/bundled-seeds';
import { signIndex } from '@openatelier/host-core/release-signing';
import {
  productManifestSchema,
  SEEDS_FILE,
  SEEDS_FORMAT,
  SEEDS_SIGNATURE_FILE,
  type ProductManifest,
  type SeedPlugin,
  type Seeds,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import type { GitHubRelease, ReleaseStore } from './github-releases.ts';
import { jsonFileBytes } from './json-file.ts';
import { type PluginCandidate, readPublishedPlugins, supportsPluginApi } from './plugin-entries.ts';
import { checkPluginBuild } from './plugin-release.ts';
import type { Withdrawal } from './release-index.ts';
import type { ReleasePlan } from './release-plan.ts';
import { pluginTagOf } from './release-tags.ts';

/** 这一版软件（这次的检出）两边的插件接口级别：种子要落在里面。 */
const THIS_APP = { pluginApi: PLUGIN_API_LEVELS.page, hostPluginApi: PLUGIN_API_LEVELS.host };

/** 定种子、签种子清单要的东西。 */
export interface SeedsInput {
  readonly plan: ReleasePlan;
  /** 这个插件的签名 job 的产物目录（`signed-plugin-<id>`）；目录不在就是那个 job 没跑成。 */
  readonly signedDirectoryOf: (id: string) => string;
  readonly store: ReleaseStore;
  readonly releases: readonly GitHubRelease[];
  /** 撤回记号（取总清单里的最新版时跳过撤回的）。 */
  readonly withdrawals: readonly Withdrawal[];
  /** 软件认的清单公钥：核这次签好的包、核签好的种子清单。 */
  readonly publicKey: string;
  /** 清单私钥（PKCS#8 PEM）：签种子清单。 */
  readonly privateKeyPem: string;
  /**
   * 这次要签的插件都签成了（签名 job 成了或者没跑）。有一个没签成，发插件那一步一个都不发，种子带这次签的版本就会是一个不在任何
   * release 里的版本（一审 S4），这时失败。
   */
  readonly isEveryPluginSigned: boolean;
  /** 写到哪个目录（种子清单、签名、各插件包）。 */
  readonly out: string;
}

/** 一个种子这次带的那一版：产物清单、包的附件名、包的字节。 */
export interface ChosenSeed {
  readonly manifest: ProductManifest;
  readonly name: string;
  readonly bytes: Buffer;
}

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * 这次签好的那一版；这次不构建、构建以后「不用发」是 undefined。
 * @throws 这次要构建、签名 job 却没交产物（签名失败）时：安装包不能拿旧的顶替这次改了的插件
 */
async function signedThisTime(input: SeedsInput, id: string): Promise<ChosenSeed | undefined> {
  if (input.plan.plugins[id]?.decision !== 'build') {
    return undefined;
  }
  const directory = input.signedDirectoryOf(id);
  if (!existsSync(directory)) {
    throw new Error(`${id} 这次要构建，签名 job 却没交产物：它签名没成，安装包不能拿旧的顶替`);
  }
  const checked = await checkPluginBuild({
    plan: input.plan,
    id,
    directory,
    publicKey: input.publicKey,
  });
  if (checked === undefined) {
    return undefined;
  }
  if (!input.isEveryPluginSigned) {
    throw new Error(
      `这次有插件没签成，插件一个都不会发：${id} 这次签的这一版发不出去，安装包不能带它`,
    );
  }
  const manifest = productManifestSchema.parse(JSON.parse(checked.manifestBytes.toString('utf8')));
  return { manifest, name: basename(checked.file), bytes: readFileSync(checked.file) };
}

/**
 * 总清单里这个插件没撤回的最新版（撤回了就是前一个），下下来核 sha256（GitHub 上传时算的 digest）。
 * @throws 没有可用的版本、下载失败、sha256 对不上时
 */
async function latestPublished(
  input: SeedsInput,
  published: readonly PluginCandidate[],
  id: string,
): Promise<ChosenSeed> {
  const candidate = published.find(({ manifest }) => manifest.id === id);
  if (candidate === undefined) {
    throw new Error(`${id} 这次没构建，总清单里也没有能用的版本`);
  }
  const { manifest, attachment } = candidate;
  const bytes = await input.store.downloadAsset(pluginTagOf(id, manifest.version), attachment.name);
  if (sha256Of(bytes) !== attachment.sha256) {
    throw new Error(`${attachment.name} 下下来跟 GitHub 记的 sha256 对不上`);
  }
  return { manifest, name: attachment.name, bytes };
}

/**
 * 带进安装包之前核：是系统插件、这一版软件两边的接口级别够它用。不兼容就失败，不悄悄退到更旧的版本。
 * @throws 有一条不对时
 */
function assertBundlable(chosen: ChosenSeed): void {
  const { id, version, kind, pluginApi } = chosen.manifest;
  if (kind !== 'system') {
    throw new Error(`${id} ${version} 不是系统插件，不进安装包`);
  }
  if (!supportsPluginApi(THIS_APP, pluginApi)) {
    throw new Error(`${id} ${version} 要的插件接口级别这一版软件不认，先让它跟着改`);
  }
}

function seedOf(chosen: ChosenSeed): SeedPlugin {
  const { id, version, fingerprint } = chosen.manifest;
  const file = { name: chosen.name, size: chosen.bytes.length, sha256: sha256Of(chosen.bytes) };
  return { id, version, kind: 'system', file: { ...file, fingerprint } };
}

/**
 * 把定好的几个包写进 `out`，写种子清单（给 `app` 这一版软件）、用清单私钥签，再用软件认的公钥照 host 的核法读一遍，核不过就失败。
 * `seeds` 作业和打带种子的测试包都走这一份。回种子清单。
 * @throws 写不了、签好的核不过时
 */
export async function writeSeedsDirectory(input: {
  readonly out: string;
  readonly app: string;
  readonly packages: readonly ChosenSeed[];
  readonly privateKeyPem: string;
  readonly publicKey: string;
}): Promise<Seeds> {
  mkdirSync(input.out, { recursive: true });
  for (const chosen of input.packages) {
    writeFileSync(join(input.out, chosen.name), chosen.bytes);
  }
  const seeds: Seeds = {
    format: SEEDS_FORMAT,
    app: input.app,
    plugins: input.packages.map(seedOf),
  };
  const seedsBytes = jsonFileBytes(seeds);
  writeFileSync(join(input.out, SEEDS_FILE), seedsBytes);
  writeFileSync(join(input.out, SEEDS_SIGNATURE_FILE), signIndex(seedsBytes, input.privateKeyPem));
  const reading = await readSeedsIn({ directory: input.out, publicKey: input.publicKey });
  if (!reading.ok) {
    throw new Error(`签好的种子清单自己核不过：${reading.problem}`);
  }
  return seeds;
}

/**
 * 定种子、写包、写并签种子清单（plan 里的 `seeds` 一个个来）：这次签了包的用它；这次没构建、或者构建以后「不用发」的，取总清单
 * 里没撤回的最新版。回种子清单。
 * @throws 签名 job 没交产物、种子是这次签的而别的插件没签成、总清单里没有能用的版本、不是系统插件、接口级别不兼容、下载失败、
 *   签好的核不过时
 */
export async function writeReleaseSeeds(input: SeedsInput): Promise<Seeds> {
  // 总清单的插件只在有种子要取它时读一次（要下每个插件的产物清单）
  let published: Promise<PluginCandidate[]> | undefined;
  const readPublished = (): Promise<PluginCandidate[]> => {
    published ??= readPublishedPlugins(input);
    return published;
  };
  const packages: ChosenSeed[] = [];
  for (const id of input.plan.seeds) {
    const chosen =
      (await signedThisTime(input, id)) ??
      (await latestPublished(input, await readPublished(), id));
    assertBundlable(chosen);
    packages.push(chosen);
  }
  return writeSeedsDirectory({ ...input, app: input.plan.app.version, packages });
}
