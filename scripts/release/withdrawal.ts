/**
 * 撤回和撤回的撤回（需求 0228，设计第 10 节）：只在 GitHub 上打或删记号 `withdrawn/<tag>`、改 release 标题给人看，
 * 不动 release 本身（开了「不可改 release」以后附件改不了，删了版本号就作废）。总清单由 0184 的重算脚本读记号算，
 * 这里不碰。
 */
import type { GitHubRelease, ReleaseStore } from './github-releases.ts';
import { readPublishedPlugins } from './plugin-entries.ts';
import {
  pluginsDroppedByWithdrawing,
  readPublishedApps,
  readWithdrawals,
} from './release-index.ts';
import { appVersionOfTag, pluginOfTag, WITHDRAWN_TAG_PREFIX } from './release-tags.ts';

/** 撤回了的 release 标题前面加的字，给在 GitHub 页面上看的人。 */
const WITHDRAWN_TITLE_PREFIX = '（已撤回）';
const LINE_BREAK = /[\r\n]/;
const FRACTIONAL_SECONDS = /\.\d+Z$/;

/**
 * 被撤回的只能是已发布的软件 release 或插件 release（需求 0247）。
 * @throws 不是软件或插件的 tag、没有这条 release、它还是草稿时
 */
async function publishedRelease(store: ReleaseStore, tag: string): Promise<GitHubRelease> {
  const isReleaseTag = appVersionOfTag(tag) !== undefined || pluginOfTag(tag) !== undefined;
  if (!isReleaseTag) {
    throw new Error(
      `${tag} 不是软件 release 的 tag（app-v<版本>），也不是插件 release 的 tag（plugin-<id>-v<版本>）`,
    );
  }
  const release = (await store.list()).find((candidate) => candidate.tag === tag);
  if (release === undefined || release.isDraft) {
    throw new Error(`${tag} 不是已发布的 release`);
  }
  return release;
}

/**
 * 打 tag 的时间：GitHub REST（Create a tag object）写的格式是 `YYYY-MM-DDTHH:MM:SSZ`，到秒、不带毫秒。撤回是救急用的，
 * 别在那时候因为格式被拒（422）。
 */
function tagTimestampOf(now: Date): string {
  return now.toISOString().replace(FRACTIONAL_SECONDS, 'Z');
}

/** 这一版现有的撤回原因；没撤回过是 undefined。 */
function existingReasonOf(repository: string, tag: string): string | undefined {
  return readWithdrawals(repository).find((withdrawal) => withdrawal.tag === tag)?.reason;
}

/**
 * 撤回软件的一版之前核（需求 0268，0263 审核 S8、0268 一审 S3）：撤回以后，每个系统插件还有没有接口级别够它用的、没撤回的软件
 * 版本。没有的话它会掉出总清单：带页面一侧的（画布、侧边栏、设置这类）没装它的机器（新装、修复）就拿不到这块界面；只有后台的
 * 不在安装包里，用户机器上会被「移除总清单里没有的系统插件」直接删掉，更糟。有就拒绝撤回，写清是哪几个。
 * @throws 有系统插件会掉出总清单、读已发布的 release 失败时
 */
async function assertSystemPluginsStayListed(input: {
  readonly store: ReleaseStore;
  readonly repository: string;
  readonly tag: string;
}): Promise<void> {
  const releases = await input.store.list();
  const withdrawals = readWithdrawals(input.repository);
  const dropped = pluginsDroppedByWithdrawing({
    apps: (await readPublishedApps(input.store, releases)).map(({ entry }) => entry),
    plugins: await readPublishedPlugins({ store: input.store, releases, withdrawals }),
    withdrawals,
    tag: input.tag,
  });
  const systemPlugins = dropped
    .filter(({ manifest }) => manifest.kind === 'system')
    .map(({ manifest }) => `${manifest.id} ${manifest.version}`);
  if (systemPlugins.length > 0) {
    throw new Error(
      `撤回 ${input.tag} 以后，系统插件 ${systemPlugins.join('、')} 没有接口级别够用的软件版本，会掉出总清单：先发一版够新的软件再撤`,
    );
  }
}

/**
 * 撤回一版：核对是已发布的软件或插件 release，打附注 tag `withdrawn/<tag>`（说明就是原因，指向 release 的目标提交），再给
 * 标题加「（已撤回）」。记号是唯一的依据，所以先打记号、后改标题。能重跑：记号已经在、原因一样，就当打过了，只补标题。
 * 撤软件的一版之前先核系统插件不会因此掉出总清单（{@link assertSystemPluginsStayListed}）。
 * @param input.repository 本地检出（要有 tag），用来看记号是不是已经有了
 * @throws 原因是空的或者不止一行、tag 不对、已经用别的原因撤回过、会让系统插件掉出总清单、GitHub 操作失败时
 */
export async function withdrawRelease(input: {
  readonly store: ReleaseStore;
  readonly repository: string;
  readonly tag: string;
  readonly reason: string;
  readonly now: Date;
}): Promise<void> {
  const reason = input.reason.trim();
  if (reason === '' || LINE_BREAK.test(reason)) {
    throw new Error('撤回原因要写一句话（一行、不能是空的），会显示给装着它的人');
  }
  const release = await publishedRelease(input.store, input.tag);
  const existingReason = existingReasonOf(input.repository, input.tag);
  if (existingReason !== undefined && existingReason !== reason) {
    throw new Error(
      `${input.tag} 已经撤回过了（原因：${existingReason}），不覆盖；要改原因，先撤回的撤回再撤一次`,
    );
  }
  if (existingReason === undefined && appVersionOfTag(input.tag) !== undefined) {
    await assertSystemPluginsStayListed(input);
  }
  if (existingReason === undefined) {
    await input.store.createAnnotatedTag({
      name: `${WITHDRAWN_TAG_PREFIX}${input.tag}`,
      targetCommit: release.targetCommit,
      message: reason,
      at: tagTimestampOf(input.now),
    });
  }
  if (!release.title.startsWith(WITHDRAWN_TITLE_PREFIX)) {
    await input.store.setTitle(input.tag, `${WITHDRAWN_TITLE_PREFIX}${release.title}`);
  }
}

/**
 * 撤回的撤回：删掉记号，标题去掉「（已撤回）」；插件的 release 已经被「只留 10 条」删掉的，只删记号。先删记号、后改标题，理由同上。能重跑：记号已经删了、标题还带着
 * 「（已撤回）」，就只改标题。
 * @throws 没撤回过（没有记号、标题也没有前缀）、tag 不对、GitHub 操作失败时
 */
export async function undoWithdrawal(input: {
  readonly store: ReleaseStore;
  readonly repository: string;
  readonly tag: string;
}): Promise<void> {
  const hasMark = existingReasonOf(input.repository, input.tag) !== undefined;
  const hasRelease = (await input.store.list()).some((release) => release.tag === input.tag);
  // 插件的 release 只留 10 条，旧的被删了记号还在（需求 0247）：这时只删记号，没有标题可改
  const isPrunedPluginRelease = pluginOfTag(input.tag) !== undefined && hasMark && !hasRelease;
  if (isPrunedPluginRelease) {
    await input.store.removeTag(`${WITHDRAWN_TAG_PREFIX}${input.tag}`);
    return;
  }
  const release = await publishedRelease(input.store, input.tag);
  const hasTitlePrefix = release.title.startsWith(WITHDRAWN_TITLE_PREFIX);
  if (!hasMark && !hasTitlePrefix) {
    throw new Error(`${input.tag} 没有撤回过（没有 ${WITHDRAWN_TAG_PREFIX}${input.tag}）`);
  }
  if (hasMark) {
    await input.store.removeTag(`${WITHDRAWN_TAG_PREFIX}${input.tag}`);
  }
  if (hasTitlePrefix) {
    await input.store.setTitle(input.tag, release.title.slice(WITHDRAWN_TITLE_PREFIX.length));
  }
}
