/**
 * 发布软件这一版（需求 0184，设计第 5.2 节 publish）：生成 `app-entry.json`，建草稿预发布、传齐附件、再发布。
 * `app-entry.json` 在这里生成而不在构建时：`publishedAt` 在构建时还不知道；开了「不可改 release」以后附件一发布就
 * 锁死，没法回头补。dry-run 时 index 用同一个函数现生成一份，当作「待发布」的那一版。
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppEntry } from '@openatelier/protocol';
import { RELEASE_IDENTITIES } from '@openatelier/web/desktop-bridge';
import type { ReleaseStore } from './github-releases.ts';
import type { PackageResult } from './package-result.ts';
import type { ReleasePlan } from './release-plan.ts';
import { APP_ENTRY_FILE, PUBLISHED_CHANNEL } from './release-tags.ts';
import { jsonFileBytes } from './json-file.ts';

/** release 标题和正文里写的应用名：跟打包出来的应用同一个名字，只从身份表取。 */
const APP_NAME = RELEASE_IDENTITIES[PUBLISHED_CHANNEL].appName;

/**
 * 这一版的软件条目：版本、tag、变更记录来自 plan，其余来自打包结果。
 * @throws 打包结果跟 plan 不是同一版、或者不是在合进来的那个 alpha 提交上打的时
 */
export function appEntryOf(input: {
  readonly plan: ReleasePlan;
  readonly result: PackageResult;
  readonly publishedAt: string;
}): AppEntry {
  const { plan, result } = input;
  const { app } = plan;
  if (result.version !== app.version) {
    throw new Error(`打出来的是 ${result.version}，plan 要发的是 ${app.version}`);
  }
  if (!plan.alphaCommit.startsWith(result.commit)) {
    throw new Error(`打包用的提交 ${result.commit} 不是合进来的 alpha 提交 ${plan.alphaCommit}`);
  }
  const { name, size, sha256 } = result.zip;
  return {
    version: app.version,
    commit: result.commit,
    tag: app.tag,
    publishedAt: input.publishedAt,
    minimumOS: result.minimumOS,
    pluginApi: result.pluginApi,
    hostPluginApi: result.hostPluginApi,
    dataFormats: result.dataFormats,
    files: { [result.platform]: { name, size, sha256 } },
    changes: [...app.changes],
  };
}

function releaseNotesOf(entry: AppEntry): string {
  const changes = entry.changes.map((change) => `- ${change.title}（${change.commit}）`);
  return [`${APP_NAME} ${entry.version}`, '', '这一版的改动：', '', ...changes].join('\n');
}

/**
 * 把这一版发成预发布 release：上次做到一半留下的同名草稿先删掉；附件传齐以后才发布，不会出现「半个 release」。
 * 预发布永远当不了 latest，不会抢走总清单的位置。
 * @throws 这一版已经发布过（plan 该挡住的）、GitHub 操作失败时
 */
export async function publishApp(input: {
  readonly store: ReleaseStore;
  readonly plan: ReleasePlan;
  readonly result: PackageResult;
  /** 要传上去的 zip（核过跟打包结果一样的那一个）。 */
  readonly zipFile: string;
  /** 放 `app-entry.json` 的空目录。 */
  readonly workDirectory: string;
  readonly now: Date;
}): Promise<AppEntry> {
  const { store, plan } = input;
  const { tag, version } = plan.app;
  const existing = (await store.list()).find((release) => release.tag === tag);
  if (existing !== undefined && !existing.isDraft) {
    throw new Error(`${tag} 已经发布过，不覆盖`);
  }
  if (existing !== undefined) {
    console.log(`删掉上次留下的草稿 ${tag}`);
    await store.removeDraft(tag);
  }
  const entry = appEntryOf({ ...input, publishedAt: input.now.toISOString() });
  const entryFile = join(input.workDirectory, APP_ENTRY_FILE);
  writeFileSync(entryFile, jsonFileBytes(entry));
  await store.createDraft({
    tag,
    targetCommit: plan.alphaCommit,
    title: `${APP_NAME} ${version}`,
    notes: releaseNotesOf(entry),
    isPrerelease: true,
  });
  await store.uploadAsset(tag, input.zipFile);
  await store.uploadAsset(tag, entryFile);
  await store.publish(tag, { isLatest: false });
  return entry;
}
