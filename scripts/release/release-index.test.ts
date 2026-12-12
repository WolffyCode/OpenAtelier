import { signIndex } from '@openatelier/host-core/release-signing';
import { productManifestSchema } from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { newTestSigningKey } from '@openatelier/testkit/node';
import { afterEach, describe, expect, test } from 'vitest';
import { jsonFileBytes } from './json-file.ts';
import type { PluginCandidate } from './plugin-entries.ts';
import {
  composeIndex,
  hasSameContent,
  nextIndexSequence,
  readLatestIndex,
  readPublishedApps,
  readWithdrawals,
  type Withdrawal,
} from './release-index.ts';
import { APP_ENTRY_FILE, INDEX_FILE, INDEX_SIGNATURE_FILE } from './release-tags.ts';
import { closeFakeGitHubs, fakeReleaseStore } from './testing/fake-release-store.ts';
import { commit, git, newRepository, removeTemporaryRepositories } from './testing/git-history.ts';
import { appEntryFixture, seedApp, TEST_GITHUB_REPOSITORY } from './testing/release-fixtures.ts';

afterEach(removeTemporaryRepositories);
afterEach(closeFakeGitHubs);

const GENERATED_AT = '2026-12-12T08:05:00.000Z';

function withdrawalRecord(version: string) {
  return { version, reason: '启动时会把画布清空', at: '2026-12-12T09:00:00+08:00' };
}

function withdrawal(tag: string, reason = '启动时会把画布清空'): Withdrawal {
  return { tag, reason, at: '2026-12-12T09:00:00+08:00' };
}

function compose(
  apps: ReturnType<typeof appEntryFixture>[],
  withdrawals: Withdrawal[] = [],
  plugins: PluginCandidate[] = [],
) {
  return composeIndex({
    apps,
    plugins,
    withdrawals,
    sequence: 3,
    generatedAt: GENERATED_AT,
    repository: TEST_GITHUB_REPOSITORY,
  });
}

describe('按已发布的 release 重算总清单', () => {
  test('beta 取没撤回的里面版本最高的；release 通道是 null，插件是空的', () => {
    const index = compose([
      appEntryFixture('0.1.0-beta'),
      appEntryFixture('0.10.0-beta'),
      appEntryFixture('0.2.0-beta'),
    ]);
    expect(index).toEqual({
      format: 1,
      sequence: 3,
      generatedAt: GENERATED_AT,
      repository: TEST_GITHUB_REPOSITORY,
      app: { beta: appEntryFixture('0.10.0-beta'), release: null },
      plugins: {},
      withdrawn: { app: [], plugins: {} },
    });
  });

  test('撤回的版本不推荐，记进 withdrawn.app；全撤回了 beta 是 null', () => {
    const apps = [appEntryFixture('0.1.0-beta'), appEntryFixture('0.2.0-beta')];
    const oneWithdrawn = compose(apps, [withdrawal('app-v0.2.0-beta')]);
    expect(oneWithdrawn.app.beta?.version).toBe('0.1.0-beta');
    expect(oneWithdrawn.withdrawn.app).toEqual([
      { version: '0.2.0-beta', reason: '启动时会把画布清空', at: '2026-12-12T09:00:00+08:00' },
    ]);
    const allWithdrawn = compose(apps, [
      withdrawal('app-v0.2.0-beta'),
      withdrawal('app-v0.1.0-beta'),
    ]);
    expect(allWithdrawn.app.beta).toBeNull();
    expect(allWithdrawn.withdrawn.app.map((item) => item.version)).toEqual([
      '0.1.0-beta',
      '0.2.0-beta',
    ]);
  });

  test('撤回记号指向的不是已发布的软件 release、也不是插件的：失败，不悄悄跳过', () => {
    const apps = [appEntryFixture('0.1.0-beta')];
    expect(() => compose(apps, [withdrawal('index-3')])).toThrow('不是已发布的软件 release');
    expect(() => compose(apps, [withdrawal('app-v0.9.0-beta')])).toThrow(
      '不是已发布的软件 release',
    );
  });

  test('插件的撤回记号按插件 id 记进 withdrawn.plugins，版本从低到高；release 删了也照记（需求 0247）', () => {
    const index = compose(
      [appEntryFixture('0.1.0-beta')],
      [
        withdrawal('plugin-openatelier.demo-service-v0.2.0-beta'),
        withdrawal('plugin-openatelier.demo-service-v0.1.0-beta'),
        withdrawal('plugin-alice.x-v2-v1.0.0-beta'),
      ],
    );
    expect(index.withdrawn).toEqual({
      app: [],
      plugins: {
        'openatelier.demo-service': [
          withdrawalRecord('0.1.0-beta'),
          withdrawalRecord('0.2.0-beta'),
        ],
        'alice.x-v2': [withdrawalRecord('1.0.0-beta')],
      },
    });
    expect(index.app.beta?.version).toBe('0.1.0-beta');
  });

  test('插件条目的 minApp 只看没撤回的 beta 软件版本（需求 0249）', () => {
    const levelTwo = {
      pluginApi: { level: 2, minLevel: 2 },
      hostPluginApi: { level: 2, minLevel: 2 },
    };
    const apps = [appEntryFixture('0.1.0-beta', levelTwo), appEntryFixture('0.2.0-beta', levelTwo)];
    const plugin: PluginCandidate = {
      manifest: productManifestSchema.parse(testProductManifestOf({ pluginApi: { page: 2 } })),
      attachment: { name: 'tester.product-0.1.0-beta.oaplugin', size: 1, sha256: 'c'.repeat(64) },
      publishedAt: '2026-12-12T08:00:00Z',
    };
    expect(compose(apps, [], [plugin]).plugins['tester.product']).toMatchObject({
      beta: { version: '0.1.0-beta', minApp: '0.1.0-beta' },
      release: null,
    });
    const withdrawn = compose(apps, [withdrawal('app-v0.1.0-beta')], [plugin]);
    expect(withdrawn.plugins['tester.product']).toMatchObject({ beta: { minApp: '0.2.0-beta' } });
  });

  test('比内容时不看序号和生成时间、不看键的顺序', () => {
    const index = compose([appEntryFixture('0.1.0-beta')]);
    const reordered = JSON.parse(JSON.stringify({ ...index, sequence: 9, generatedAt: 'x' }));
    expect(hasSameContent(index, reordered)).toBe(true);
    expect(hasSameContent(index, compose([appEntryFixture('0.2.0-beta')]))).toBe(false);
  });
});

describe('读已发布的软件 release', () => {
  test('读出每条已发布软件 release 的 app-entry.json；草稿、总清单不算', async () => {
    const store = await fakeReleaseStore();
    seedApp(store, appEntryFixture('0.1.0-beta'), 'c1');
    store.seed({
      tag: 'app-v0.2.0-beta',
      targetCommit: 'c2',
      isPrerelease: true,
      isDraft: true,
      files: {},
    });
    store.seed({ tag: 'index-1', targetCommit: 'b1', isPrerelease: false, files: {} });
    const apps = await readPublishedApps(store, await store.list());
    expect(apps.map((app) => [app.entry.version, app.release.targetCommit])).toEqual([
      ['0.1.0-beta', 'c1'],
    ]);
  });

  test('附件缺了、格式不对、写的版本跟 tag 对不上：失败', async () => {
    const missing = await fakeReleaseStore();
    missing.seed({ tag: 'app-v0.1.0-beta', targetCommit: 'c1', isPrerelease: true, files: {} });
    await expect(readPublishedApps(missing, await missing.list())).rejects.toThrow(
      `没有 ${APP_ENTRY_FILE}`,
    );
    const broken = await fakeReleaseStore();
    broken.seed({
      tag: 'app-v0.1.0-beta',
      targetCommit: 'c1',
      isPrerelease: true,
      files: { [APP_ENTRY_FILE]: '{' },
    });
    await expect(readPublishedApps(broken, await broken.list())).rejects.toThrow('格式不对');
    const mismatched = await fakeReleaseStore();
    mismatched.seed({
      tag: 'app-v0.1.0-beta',
      targetCommit: 'c1',
      isPrerelease: true,
      files: { [APP_ENTRY_FILE]: JSON.stringify(appEntryFixture('0.2.0-beta')) },
    });
    await expect(readPublishedApps(mismatched, await mismatched.list())).rejects.toThrow('对不上');
  });
});

describe('撤回记号', () => {
  test('读附注 tag 的说明当原因；轻量 tag 不认', () => {
    const repository = newRepository();
    commit(repository, 'chore: 搭骨架', ['apps/host/src/main.ts']);
    git(repository, 'tag', '-a', 'withdrawn/app-v0.1.0-beta', '-m', '启动时会把画布清空');
    const [only] = readWithdrawals(repository);
    expect(only?.tag).toBe('app-v0.1.0-beta');
    expect(only?.reason).toBe('启动时会把画布清空');
    expect(Number.isNaN(Date.parse(only?.at ?? ''))).toBe(false);
    git(repository, 'tag', 'withdrawn/app-v0.2.0-beta');
    expect(() => readWithdrawals(repository)).toThrow('要是附注 tag');
  });
});

describe('总清单的序号和线上那一份', () => {
  test('序号是现存 index-<n>（含草稿）里最大的加 1，只增不减', async () => {
    const store = await fakeReleaseStore();
    expect(nextIndexSequence(await store.list())).toBe(1);
    store.seed({ tag: 'index-9', targetCommit: 'b', isPrerelease: false, files: {} });
    store.seed({
      tag: 'index-12',
      targetCommit: 'b',
      isPrerelease: false,
      isDraft: true,
      files: {},
    });
    store.seed({ tag: 'index-x', targetCommit: 'b', isPrerelease: false, files: {} });
    expect(nextIndexSequence(await store.list())).toBe(13);
  });

  test('读 n 最大的那份并核签名；没有、签名核不过，都给原因', async () => {
    const key = newTestSigningKey();
    const store = await fakeReleaseStore();
    const read = async (publicKey = key.publicKey) =>
      readLatestIndex({
        store,
        releases: await store.list(),
        publicKey,
        repository: TEST_GITHUB_REPOSITORY,
      });
    expect(await read()).toEqual({ ok: false, kind: 'invalid', problem: '还没有发过总清单' });
    for (const sequence of [2, 10]) {
      const bytes = jsonFileBytes({ ...compose([appEntryFixture('0.1.0-beta')]), sequence });
      store.seed({
        tag: `index-${String(sequence)}`,
        targetCommit: 'b',
        isPrerelease: false,
        files: { [INDEX_FILE]: bytes, [INDEX_SIGNATURE_FILE]: signIndex(bytes, key.privateKeyPem) },
      });
    }
    const reading = await read();
    expect(reading.ok && reading.index.sequence).toBe(10);
    const other = newTestSigningKey();
    expect(await read(other.publicKey)).toMatchObject({ ok: false });
  });
});
