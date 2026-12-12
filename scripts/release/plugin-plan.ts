/**
 * plan 里每个插件的那一条（需求 0247，方案第 5 节第 3 处，设计第 8.4、8.5 节）：只用不跑插件代码就能知道的东西定
 * 「要不要构建」——路径规则和锁文件规则算出来的版本号，跟这个插件已发布的 release 过同一个版本门禁。指纹要构建才算得出，
 * 在每个插件自己的构建 job 里跟这里给的上一次的指纹比，见 `plugin-release.ts`。
 */
import { join } from 'node:path';
import { isPluginId, productManifestSchema } from '@openatelier/protocol';
import { compareVersions, fullVersionOf, z } from '@openatelier/sdk';
import { listRepositoryPlugins, readSourceManifest } from '../plugins/plugin-directory.ts';
import { pluginReleaseUnitOf } from '../plugins/plugin-units.ts';
import type { GitHubRelease, ReleaseStore } from './github-releases.ts';
import {
  pluginManifestNameOf,
  pluginOfTag,
  pluginPackageNameOf,
  pluginTagOf,
  PUBLISHED_CHANNEL,
} from './release-tags.ts';
import { gitSucceeds } from './repository-git.ts';
import { decideVersion, type PublishedVersion } from './version-gate.ts';
import { computeVersion } from './versions.ts';

/**
 * 一个插件这次：
 * - `build`：版本号是新的，给它单起一个构建 job，跟上一次发布的指纹比，变了才发；
 * - `nothing`：这一版已经发过、从那以后没改到它。
 */
export const pluginPlanSchema = z.object({
  decision: z.enum(['build', 'nothing']),
  /** 插件目录，相对仓库根，比如 `plugins/demo-service`。 */
  directory: z.string(),
  version: z.string(),
  tag: z.string(),
  /** 要构建时：版本最高的那条已发布 release（撤回的也算）的指纹，没发过是 null；不构建时是 null。 */
  previousFingerprint: z.string().nullable(),
});

export type PluginPlan = z.output<typeof pluginPlanSchema>;

/** 这个插件已发布的 release（撤回的也算；草稿不算），每条该有包和产物清单两个附件。 */
function publishedVersionsOf(releases: readonly GitHubRelease[], id: string): PublishedVersion[] {
  return releases.flatMap((release) => {
    const plugin = pluginOfTag(release.tag);
    if (release.isDraft || plugin?.id !== id) {
      return [];
    }
    const expectedAssets = [
      { name: pluginPackageNameOf(id, plugin.version) },
      { name: pluginManifestNameOf(id, plugin.version) },
    ];
    return [{ version: plugin.version, release, expectedAssets }];
  });
}

/**
 * 版本最高的那条已发布 release 的指纹，从它的产物清单附件里读；没发过是 null。撤回的也算：撤回以后总清单回到更旧的
 * 一版，要是跟那一版比，「改回去」的提交会被判成不用发，装着撤回那一版的人就等不到新版。
 * @throws 附件读不出、不是产物清单时
 */
async function previousFingerprintOf(
  store: ReleaseStore,
  id: string,
  published: readonly PublishedVersion[],
): Promise<string | null> {
  const latest = published.toSorted((left, right) =>
    compareVersions(right.version, left.version),
  )[0];
  if (latest === undefined) {
    return null;
  }
  const name = pluginManifestNameOf(id, latest.version);
  const bytes = await store.downloadAsset(latest.release.tag, name);
  const parsed = productManifestSchema.safeParse(JSON.parse(bytes.toString('utf8')));
  if (!parsed.success) {
    throw new Error(`插件 release ${latest.release.tag} 的 ${name} 不是产物清单`);
  }
  return parsed.data.fingerprint;
}

/**
 * 仓库里每个打过起点标签 `major/<id>@<n>` 的插件这次要做什么，按 id。没有起点标签的插件还没开始发版，不在结果里：
 * 打标签就是开关，现有插件不用另列名单。
 * @throws 版本门禁不过、已发布的插件 release 读不出时
 */
export async function planPlugins(input: {
  readonly repository: string;
  readonly alphaCommit: string;
  readonly store: ReleaseStore;
  readonly releases: readonly GitHubRelease[];
}): Promise<Record<string, PluginPlan>> {
  const plans: Record<string, PluginPlan> = {};
  for (const plugin of listRepositoryPlugins(input.repository)) {
    const computed = computeVersion(
      input.repository,
      input.alphaCommit,
      pluginReleaseUnitOf(plugin),
    );
    if (computed.majorTag === null) {
      console.log(`${plugin.id}：没有起点标签，还不发版`);
      continue;
    }
    // id 会拼进 tag、附件名、产物名和路径，开始发版的插件先核写法
    if (!isPluginId(plugin.id)) {
      throw new Error(`${plugin.root} 的 id「${plugin.id}」不是插件 id 的写法，不发`);
    }
    const version = fullVersionOf(computed.core, { channel: PUBLISHED_CHANNEL, build: null });
    const published = publishedVersionsOf(input.releases, plugin.id);
    const decision = decideVersion({
      version,
      published,
      isAncestorOfRelease: (commit) =>
        gitSucceeds(input.repository, ['merge-base', '--is-ancestor', commit, input.alphaCommit]),
    });
    const isNew = decision === 'publish';
    plans[plugin.id] = {
      decision: isNew ? 'build' : 'nothing',
      directory: plugin.root,
      version,
      tag: pluginTagOf(plugin.id, version),
      previousFingerprint: isNew
        ? await previousFingerprintOf(input.store, plugin.id, published)
        : null,
    };
  }
  return plans;
}

// 源清单原样读出来，只看这两项；别的由打包检查核
const uiSystemPluginSchema = z.looseObject({
  kind: z.string().optional(),
  uiRole: z.string().optional(),
});

function isUiSystemPlugin(repository: string, root: string): boolean {
  const parsed = uiSystemPluginSchema.safeParse(readSourceManifest(join(repository, root)));
  return parsed.success && parsed.data.kind === 'system' && parsed.data.uiRole !== undefined;
}

/**
 * 这次要进安装包的插件（需求 0268）：仓库 `plugins/` 下源清单写了 `uiRole` 的系统插件，不手写名单。哪一版由 `seeds` 作业定
 * （构建以后才知道「不用发」），这里只给 id。
 * @throws 有带 `uiRole` 的系统插件还没打起点标签（`plans` 里没有它）时：它进不了安装包，软件就少一块界面
 */
export function planSeeds(
  repository: string,
  plans: Readonly<Record<string, PluginPlan>>,
): string[] {
  const ids = listRepositoryPlugins(repository)
    .filter((plugin) => isUiSystemPlugin(repository, plugin.root))
    .map((plugin) => plugin.id);
  const unstarted = ids.filter((id) => plans[id] === undefined);
  if (unstarted.length > 0) {
    throw new Error(
      `${unstarted.join('、')} 带 uiRole、要进安装包，还没有起点标签：先打 major/<id>@<n>`,
    );
  }
  return ids;
}
