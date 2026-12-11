/**
 * 发总清单（需求 0184，设计第 5.2 节 index）：按已发布的 release 重算一份、发成正式的 latest release `index-<n>`、
 * 发完自检 latest 确实跳到它、只留最近 10 条；每个插件的 release 也只留最近 10 条（需求 0247，设计第 9.2 节第 8 条）。
 * 签名在单独的一步做（只有那一步拿得到私钥），不在这里。
 */
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { appUpdatePaths } from '@openatelier/host-core/app-update-install';
import { RELEASES_PAGE_URL, type ReleaseIndex, releaseIndexSchema } from '@openatelier/protocol';
import { compareVersions } from '@openatelier/sdk';
import { RELEASE_IDENTITIES } from '@openatelier/web/desktop-bridge';
import type { ReleaseStore } from './github-releases.ts';
import type { PendingRelease } from './pending-release.ts';
import { readPublishedPlugins } from './plugin-entries.ts';
import {
  composeIndex,
  nextIndexSequence,
  readPublishedApps,
  readWithdrawals,
} from './release-index.ts';
import {
  appTagOf,
  INDEX_FILE,
  INDEX_SIGNATURE_FILE,
  indexSequenceOfTag,
  indexTagOf,
  pluginOfTag,
  PUBLISHED_CHANNEL,
} from './release-tags.ts';

/** 总清单 release 只留最近这么多条。 */
const INDEX_RELEASES_KEPT = 10;
/** 每个插件的 release 只留版本最高的这么多条（撤回的也算一条）。 */
const PLUGIN_RELEASES_KEPT = 10;
/** 刚发布时 latest 的跳转可能还没换过来，隔一会再看几次。 */
const SELF_CHECK_ATTEMPTS = 10;
const SELF_CHECK_INTERVAL_MS = 3000;
const HTTP_FOUND = 302;

/**
 * 按 GitHub 上全部已发布的 release 和本地检出里的撤回记号重算一份总清单，序号取下一个。`pending` 是 dry-run 时
 * 这次构建出来、还没发布的，当作已发布的一起算：待发布的插件版本比它已发布的都新，换掉它那一条。
 * @throws 已发布的软件 release 读不出、撤回记号不对、附件下载失败时
 */
export async function composeCurrentIndex(input: {
  readonly store: ReleaseStore;
  /** 本地检出（要有 tag）。 */
  readonly repository: string;
  readonly githubRepository: string;
  readonly pending: PendingRelease;
  readonly now: Date;
}): Promise<ReleaseIndex> {
  const releases = await input.store.list();
  const published = await readPublishedApps(input.store, releases);
  const apps = published.map((app) => app.entry);
  const withdrawals = readWithdrawals(input.repository);
  const publishedPlugins = await readPublishedPlugins({
    store: input.store,
    releases,
    withdrawals,
  });
  const pendingIds = new Set(input.pending.plugins.map((plugin) => plugin.manifest.id));
  return composeIndex({
    apps: input.pending.app === undefined ? apps : [...apps, input.pending.app],
    plugins: [
      ...publishedPlugins.filter((plugin) => !pendingIds.has(plugin.manifest.id)),
      ...input.pending.plugins,
    ],
    withdrawals,
    sequence: nextIndexSequence(releases),
    generatedAt: input.now.toISOString(),
    repository: input.githubRepository,
  });
}

/**
 * 正文里给人照着做的两段（设计第 8.6 节）：第一次安装怎么放行，换包到一半断了怎么恢复。应用名、数据目录、
 * 「上一个版本」放在哪、release 页面都从定义它们的地方取，不在这里另写一份。
 */
function installGuideLines(): string[] {
  const { appName, hostHomeName } = RELEASE_IDENTITIES[PUBLISHED_CHANNEL];
  const updatePaths = appUpdatePaths(`~/${hostHomeName}`);
  const previousEntry = basename(updatePaths.previousAppOf('<版本>'));
  return [
    '第一次安装：',
    '',
    `1. 下载上面的 zip，解开后先把 ${appName} 拖进「应用程序」再打开（在别处打开更新不了）。`,
    '2. 双击被拦时，去「系统设置 › 隐私与安全性」点「仍要打开」，输登录密码。',
    `   也可以在终端里执行 \`xattr -dr com.apple.quarantine "/Applications/${appName}.app"\`。`,
    '',
    `换包到一半断了（关机、断电），「应用程序」里找不到 ${appName} 时：`,
    '',
    `1. 到 \`${updatePaths.previous}/\`（数据目录是隐藏的，在访达里按 ⌘⇧G 粘贴这个路径），把里面的 \`${previousEntry}\` 改名成 \`${appName}.app\`，拖回「应用程序」；里面有两个 \`${previousEntry}\` 时挑哪个都行；`,
    `2. 或者到 ${RELEASES_PAGE_URL} 重新下载一个版本装上。`,
  ];
}

function releaseNotesOf(index: ReleaseIndex, webBase: string): string {
  const beta = index.app.beta;
  const lines = [`第 ${String(index.sequence)} 份总清单，装好的 OpenAtelier 从这里查更新。`, ''];
  if (beta === null) {
    lines.push('beta：现在没有可用的版本。');
  } else {
    const downloads = Object.values(beta.files).map(
      (file) =>
        `- [${file.name}](${webBase}/${index.repository}/releases/download/${appTagOf(beta.version)}/${file.name})`,
    );
    lines.push(`beta：${beta.version}`, '', ...downloads);
  }
  lines.push('', ...installGuideLines());
  return lines.join('\n');
}

/** `/<仓库>/releases/download/<tag>/index.json` 里的 tag；不是这个样子是 undefined。 */
function tagInDownloadPath(target: URL, githubRepository: string): string | undefined {
  const prefix = `/${githubRepository}/releases/download/`;
  const suffix = `/${INDEX_FILE}`;
  const path = decodeURIComponent(target.pathname);
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) {
    return undefined;
  }
  const tag = path.slice(prefix.length, -suffix.length);
  return tag.includes('/') ? undefined : tag;
}

/** latest 现在跳到哪：tag 只从第一跳的地址里取，第二跳是附件存储的不透明地址，只管跟过去。 */
type LatestTarget = { readonly tag: string; readonly target: URL } | { readonly problem: string };

async function latestTargetOf(latestUrl: string, githubRepository: string): Promise<LatestTarget> {
  const response = await fetch(latestUrl, { redirect: 'manual' });
  const location = response.headers.get('location');
  if (response.status !== HTTP_FOUND || location === null) {
    return { problem: `latest 没有跳转（${String(response.status)}）` };
  }
  const target = new URL(location, latestUrl);
  const tag = tagInDownloadPath(target, githubRepository);
  if (tag === undefined) {
    return { problem: `latest 跳到的不是总清单的下载地址：${target.href}` };
  }
  return { tag, target };
}

/**
 * 请求 latest 不跟跳转，跳到的必须是刚发的那条；再下载下来，字节必须跟刚签的一样。刚发布时跳转可能还没换过来，
 * 隔一会再看，几次都不对才算失败。
 * @throws 跳到的不是刚发的、或者内容不一样时
 */
async function checkLatestIndex(input: {
  readonly webBase: string;
  readonly githubRepository: string;
  readonly tag: string;
  readonly indexBytes: Buffer;
  readonly intervalMs: number;
}): Promise<void> {
  const latestUrl = `${input.webBase}/${input.githubRepository}/releases/latest/download/${INDEX_FILE}`;
  let problem = '';
  for (let attempt = 1; attempt <= SELF_CHECK_ATTEMPTS; attempt += 1) {
    const latest = await latestTargetOf(latestUrl, input.githubRepository);
    if ('problem' in latest) {
      problem = latest.problem;
    } else if (latest.tag === input.tag) {
      const downloaded = Buffer.from(await (await fetch(latest.target)).arrayBuffer());
      if (downloaded.equals(input.indexBytes)) {
        return;
      }
      problem = `latest 下载下来的 ${INDEX_FILE} 跟刚签的不一样`;
    } else {
      problem = `latest 跳到的是 ${latest.tag}，不是 ${input.tag}`;
    }
    if (attempt < SELF_CHECK_ATTEMPTS) {
      await sleep(input.intervalMs);
    }
  }
  throw new Error(`发完自检没过：${problem}`);
}

/** 总清单 release 只留最近 10 条，删 release 连 tag 一起删。软件 release 不清。 */
async function pruneIndexReleases(store: ReleaseStore): Promise<void> {
  const sequences = (await store.list())
    .filter((release) => !release.isDraft)
    .map((release) => indexSequenceOfTag(release.tag))
    .filter((sequence) => sequence !== undefined)
    .toSorted((left, right) => right - left);
  for (const sequence of sequences.slice(INDEX_RELEASES_KEPT)) {
    console.log(`清掉旧的总清单 ${indexTagOf(sequence)}`);
    await store.removePublished(indexTagOf(sequence));
  }
}

/**
 * 每个插件的已发布 release 只留版本最高的 10 条，删 release 连 tag 一起删。总清单只写每个通道最新的那一版，撤回时退回
 * 前一个没撤回的，10 条够退；撤回记号留着（重算时照样写进 `withdrawn.plugins`）。
 */
async function prunePluginReleases(store: ReleaseStore): Promise<void> {
  const published = (await store.list()).flatMap((release) => {
    const plugin = pluginOfTag(release.tag);
    return release.isDraft || plugin === undefined ? [] : [{ tag: release.tag, ...plugin }];
  });
  const ids = [...new Set(published.map((release) => release.id))];
  for (const id of ids) {
    const stale = published
      .filter((release) => release.id === id)
      .toSorted((left, right) => compareVersions(right.version, left.version))
      .slice(PLUGIN_RELEASES_KEPT);
    for (const release of stale) {
      console.log(`清掉旧的插件 release ${release.tag}`);
      await store.removePublished(release.tag);
    }
  }
}

/**
 * 发一份签好的总清单：先删掉上次留下的 `index-*` 草稿；建草稿、传齐两个附件、再发布并显式设成 latest；发完自检，
 * 过了才清理旧的总清单和插件 release。
 * @throws GitHub 操作失败、这个序号已经发布过、自检没过时
 */
export async function publishIndex(input: {
  readonly store: ReleaseStore;
  /** 放着 `index.json` 和签好的 `index.json.sig` 的目录。 */
  readonly directory: string;
  /** beta 当前的提交：不写的话 tag 会打在默认分支 alpha 上。 */
  readonly targetCommit: string;
  readonly webBase: string;
  /** 自检没对上时隔多久再看，默认 3 秒；测试调短。 */
  readonly selfCheckIntervalMs?: number;
}): Promise<void> {
  const { store } = input;
  const indexFile = join(input.directory, INDEX_FILE);
  const indexBytes = readFileSync(indexFile);
  const index = releaseIndexSchema.parse(JSON.parse(indexBytes.toString('utf8')));
  const tag = indexTagOf(index.sequence);
  for (const release of await store.list()) {
    const isIndexRelease = indexSequenceOfTag(release.tag) !== undefined;
    if (isIndexRelease && !release.isDraft && release.tag === tag) {
      throw new Error(`${tag} 已经发布过：序号只增，不覆盖`);
    }
    if (isIndexRelease && release.isDraft) {
      console.log(`删掉上次留下的草稿 ${release.tag}`);
      await store.removeDraft(release.tag);
    }
  }
  await store.createDraft({
    tag,
    targetCommit: input.targetCommit,
    title: `OpenAtelier 总清单 ${String(index.sequence)}`,
    notes: releaseNotesOf(index, input.webBase),
    isPrerelease: false,
  });
  await store.uploadAsset(tag, indexFile);
  await store.uploadAsset(tag, join(input.directory, INDEX_SIGNATURE_FILE));
  await store.publish(tag, { isLatest: true });
  await checkLatestIndex({
    webBase: input.webBase,
    githubRepository: index.repository,
    tag,
    indexBytes,
    intervalMs: input.selfCheckIntervalMs ?? SELF_CHECK_INTERVAL_MS,
  });
  await pruneIndexReleases(store);
  await prunePluginReleases(store);
}
