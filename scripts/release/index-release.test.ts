import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signIndex } from '@openatelier/host-core/release-signing';
import { newTestSigningKey } from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { composeCurrentIndex, publishIndex } from './index-release.ts';
import { NOTHING_PENDING } from './pending-release.ts';
import { jsonFileBytes } from './json-file.ts';
import { INDEX_FILE, INDEX_SIGNATURE_FILE } from './release-tags.ts';
import {
  closeFakeGitHubs,
  fakeReleaseStore,
  FakeReleaseStore,
} from './testing/fake-release-store.ts';
import {
  commit,
  git,
  newDirectory,
  newRepository,
  removeTemporaryRepositories,
} from './testing/git-history.ts';
import {
  appEntryFixture,
  seedApp,
  seedPlugin,
  TEST_GITHUB_REPOSITORY,
} from './testing/release-fixtures.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);

const NOW = new Date('2026-12-12T08:05:00.000Z');

function repositoryWithWithdrawal(tag: string | undefined): string {
  const repository = newRepository();
  commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
  if (tag !== undefined) {
    git(repository, 'tag', '-a', `withdrawn/${tag}`, '-m', '启动时会把画布清空');
  }
  return repository;
}

describe('按 GitHub 上现在的样子重算总清单', () => {
  test('读全部已发布的软件 release 和撤回记号，序号取下一个', async () => {
    const store = await fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.0-beta'), 'c1');
    seedApp(store, appEntryFixture('0.2.0-beta'), 'c2');
    store.seed({ tag: 'index-4', targetCommit: 'b', isPrerelease: false, files: {} });
    const index = await composeCurrentIndex({
      store,
      repository: repositoryWithWithdrawal('app-v0.2.0-beta'),
      githubRepository: TEST_GITHUB_REPOSITORY,
      pending: NOTHING_PENDING,
      now: NOW,
    });
    expect(index.sequence).toBe(5);
    expect(index.generatedAt).toBe(NOW.toISOString());
    expect(index.app.beta?.version).toBe('0.1.0-beta');
    expect(index.withdrawn.app.map((item) => item.version)).toEqual(['0.2.0-beta']);
  });

  test('dry-run：还没发布的这一版当作已发布的一起算', async () => {
    const store = await fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.0-beta'), 'c1');
    const index = await composeCurrentIndex({
      store,
      repository: repositoryWithWithdrawal(undefined),
      githubRepository: TEST_GITHUB_REPOSITORY,
      pending: { app: appEntryFixture('0.1.1-beta'), plugins: [] },
      now: NOW,
    });
    expect(index.sequence).toBe(1);
    expect(index.app.beta?.version).toBe('0.1.1-beta');
  });
});

const BETA_HEAD = 'beadbeadbeadbeadbeadbeadbeadbeadbeadbead';
const key = newTestSigningKey();

/** 已经发过 `count` 份总清单（index-1 … index-count），上面放着一条已发布的软件 release。 */
async function storeWithIndexes(count: number, options: { readonly failOn?: string } = {}) {
  const store = await fakeReleaseStore(options);
  seedApp(store, appEntryFixture('0.1.0-beta'), 'c1');
  for (let sequence = 1; sequence <= count; sequence += 1) {
    store.seed({
      tag: `index-${String(sequence)}`,
      targetCommit: BETA_HEAD,
      isPrerelease: false,
      files: {},
    });
  }
  return store;
}

/** 照流水线的做法重算、签好，写进一个新目录；返回目录和总清单的字节。 */
async function signedIndexIn(store: FakeReleaseStore) {
  const index = await composeCurrentIndex({
    store,
    repository: repositoryWithWithdrawal(undefined),
    githubRepository: TEST_GITHUB_REPOSITORY,
    pending: NOTHING_PENDING,
    now: NOW,
  });
  const directory = newDirectory();
  const bytes = jsonFileBytes(index);
  writeFileSync(join(directory, INDEX_FILE), bytes);
  writeFileSync(join(directory, INDEX_SIGNATURE_FILE), signIndex(bytes, key.privateKeyPem));
  return { directory, bytes, sequence: index.sequence };
}

function publish(store: FakeReleaseStore, directory: string) {
  return publishIndex({
    store,
    directory,
    targetCommit: BETA_HEAD,
    webBase: store.github.baseUrl,
    selfCheckIntervalMs: 1,
  });
}

describe('发总清单', () => {
  test('删掉上次留下的草稿，建草稿、传齐两个附件、发布并设成 latest；latest 跳到它，旧的只留 10 条', async () => {
    const store = await storeWithIndexes(11);
    store.seed({
      tag: 'index-12',
      targetCommit: BETA_HEAD,
      isPrerelease: false,
      isDraft: true,
      files: {},
    });
    const { directory, bytes, sequence } = await signedIndexIn(store);
    expect(sequence).toBe(13);
    await publish(store, directory);
    expect(store.calls).toEqual([
      'remove-draft index-12',
      'create-draft index-13',
      `upload index-13 ${INDEX_FILE}`,
      `upload index-13 ${INDEX_SIGNATURE_FILE}`,
      'publish index-13 latest',
      'remove index-2',
      'remove index-1',
    ]);
    expect(store.github.latestTag()).toBe('index-13');
    const published = store.github.releases().find((release) => release.tag === 'index-13');
    expect(published).toMatchObject({
      isDraft: false,
      isPrerelease: false,
      targetCommit: BETA_HEAD,
    });
    const indexTags = store.github.releases().filter((release) => release.tag.startsWith('index-'));
    expect(indexTags).toHaveLength(10);
    expect(store.github.tags()).not.toContain('index-1');
    expect(await store.downloadAsset('index-13', INDEX_FILE)).toEqual(bytes);
    // 自检确实是经 latest 跳过去下的
    expect(store.github.downloads.map((download) => `${download.tag}/${download.name}`)).toContain(
      `index-13/${INDEX_FILE}`,
    );
  });

  test('每个插件只留版本最高的 10 条 release，连 tag 一起删；草稿、别的插件不动（需求 0247）', async () => {
    const store = await storeWithIndexes(1);
    const service = 'openatelier.test-echo';
    const versions = Array.from({ length: 12 }, (_, minor) => `0.${String(minor)}.0-beta`);
    for (const version of versions) {
      seedPlugin(store, { id: service, version, targetCommit: BETA_HEAD, fingerprint: version });
    }
    seedPlugin(store, {
      id: 'openatelier.test-echo-card',
      version: '0.0.0-beta',
      targetCommit: BETA_HEAD,
      fingerprint: 'card',
    });
    store.seed({
      tag: `plugin-${service}-v0.12.0-beta`,
      targetCommit: BETA_HEAD,
      isPrerelease: true,
      isDraft: true,
      files: {},
    });
    const { directory } = await signedIndexIn(store);
    await publish(store, directory);
    const removed = store.calls.filter((call) => call.startsWith('remove plugin-'));
    expect(removed).toEqual([
      `remove plugin-${service}-v0.1.0-beta`,
      `remove plugin-${service}-v0.0.0-beta`,
    ]);
    expect(store.github.tags()).not.toContain(`plugin-${service}-v0.0.0-beta`);
    const remaining = store.github.releases().map((release) => release.tag);
    expect(remaining).toContain(`plugin-${service}-v0.11.0-beta`);
    expect(remaining).toContain(`plugin-${service}-v0.12.0-beta`);
    expect(remaining).toContain('plugin-openatelier.test-echo-card-v0.0.0-beta');
  });

  test('正文写各通道的版本、下载链接、第一次安装怎么放行、换包到一半断了怎么恢复', async () => {
    const store = await storeWithIndexes(1);
    const { directory } = await signedIndexIn(store);
    await publish(store, directory);
    const notes = store.createdDrafts.find((draft) => draft.tag === 'index-2')?.notes ?? '';
    expect(notes).toContain('beta：0.1.0-beta');
    expect(notes).toContain(
      `(${store.github.baseUrl}/${TEST_GITHUB_REPOSITORY}/releases/download/app-v0.1.0-beta/OpenAtelier-0.1.0-beta-darwin-arm64.zip)`,
    );
    expect(notes).toContain('先把 OpenAtelier Beta 拖进「应用程序」再打开');
    expect(notes).toContain(
      '`xattr -dr com.apple.quarantine "/Applications/OpenAtelier Beta.app"`',
    );
    // 设计第 8.6 节：换包断了怎么恢复，路径跟换包脚本用的「上一个版本」目录、应用名一致
    expect(notes).toContain(
      '换包到一半断了（关机、断电），「应用程序」里找不到 OpenAtelier Beta 时：',
    );
    expect(notes).toContain(
      '到 `~/.openatelier-beta/app-updates/previous/`（数据目录是隐藏的，在访达里按 ⌘⇧G 粘贴这个路径），把里面的 `app-<版本>` 改名成 `OpenAtelier Beta.app`，拖回「应用程序」；里面有两个 `app-<版本>` 时挑哪个都行；',
    );
    expect(notes).toContain('到 https://github.com/WolffyCode/OpenAtelier/releases 重新下载');
  });

  test('latest 没跳到刚发的那条：自检失败，不清理旧的', async () => {
    const store = await storeWithIndexes(11);
    const { directory } = await signedIndexIn(store);
    // 模拟 GitHub 发布以后 latest 没换过来：发完马上把 latest 拨回旧的那条
    const original = store.publish.bind(store);
    store.publish = async (tag, options) => {
      await original(tag, options);
      store.github.setLatest('index-11');
    };
    await expect(publish(store, directory)).rejects.toThrow(
      'latest 跳到的是 index-11，不是 index-12',
    );
    expect(store.calls.filter((call) => call.startsWith('remove '))).toEqual([]);
  });

  test('发到一半失败（草稿传了附件还没发布）：重跑时先删草稿，序号往上走一个，照常发完', async () => {
    const failing = await storeWithIndexes(2, { failOn: 'publish index-3 latest' });
    const { directory } = await signedIndexIn(failing);
    await expect(publish(failing, directory)).rejects.toThrow('publish index-3 latest 失败');
    expect(failing.github.releases().find((release) => release.tag === 'index-3')?.isDraft).toBe(
      true,
    );

    const rerun = new FakeReleaseStore(failing.github, {});
    const again = await signedIndexIn(rerun);
    expect(again.sequence).toBe(4);
    await publish(rerun, again.directory);
    expect(rerun.calls.slice(0, 2)).toEqual(['remove-draft index-3', 'create-draft index-4']);
    expect(rerun.github.latestTag()).toBe('index-4');
  });

  test('这个序号已经发布过：不覆盖', async () => {
    const store = await storeWithIndexes(1);
    const { directory } = await signedIndexIn(store);
    store.seed({ tag: 'index-2', targetCommit: BETA_HEAD, isPrerelease: false, files: {} });
    await expect(publish(store, directory)).rejects.toThrow('index-2 已经发布过');
  });
});
