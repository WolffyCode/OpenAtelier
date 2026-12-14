import { createHash } from 'node:crypto';
import { type AppEntry, pluginEntrySchema, productManifestSchema } from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { afterEach, describe, expect, test } from 'vitest';
import {
  type PluginCandidate,
  pluginEntriesOf,
  readPublishedPlugins,
  supportsPluginApi,
} from './plugin-entries.ts';
import { pluginsDroppedByWithdrawing } from './release-index.ts';
import { pluginManifestNameOf, pluginPackageNameOf, pluginTagOf } from './release-tags.ts';
import {
  closeFakeGitHubs,
  fakeReleaseStore,
  type FakeReleaseStore,
} from './testing/fake-release-store.ts';
import { appEntryFixture } from './testing/release-fixtures.ts';

afterEach(closeFakeGitHubs);

const SERVICE = 'openatelier.test-echo';
const CARD = 'openatelier.test-echo-card';
const PUBLISHED_AT = '2026-12-12T08:00:00Z';
const PACKAGE_BYTES = Buffer.from('包的字节');

/** 0249 以前的软件：只有对客户端内核的旧级别，没有 hostPluginApi。 */
const BEFORE_HOST_LEVELS = appEntryFixture('0.0.1-beta');
/** 两边都是第 2 级。 */
const LEVEL_TWO = appEntryFixture('0.1.0-beta', {
  pluginApi: { level: 2, minLevel: 2 },
  hostPluginApi: { level: 2, minLevel: 2 },
});
/** 两边都涨到第 3 级、不再认第 2 级。 */
const LEVEL_THREE = appEntryFixture('0.2.0-beta', {
  pluginApi: { level: 3, minLevel: 3 },
  hostPluginApi: { level: 3, minLevel: 3 },
});

// 插件默认要第 2 级，跟上面几个软件版本对着算；不跟 sdk 现在的级别走
function manifestOf(overrides: Readonly<Record<string, unknown>>) {
  return productManifestSchema.parse(
    testProductManifestOf({ pluginApi: { page: 2 }, ...overrides }),
  );
}

const SERVICE_MANIFEST = manifestOf({
  id: SERVICE,
  kind: 'system',
  pluginApi: { host: 2 },
  parts: ['host'],
  registrations: {
    ...productManifestSchema.parse(testProductManifestOf()).registrations,
    services: [
      {
        name: `${SERVICE}/echo`,
        version: '1.1',
        side: 'host',
        title: '回声',
        contract: { name: `${SERVICE}/echo`, version: '1.1', methods: {}, topics: {} },
      },
    ],
  },
  version: '0.3.0-beta',
});

const CARD_MANIFEST = manifestOf({
  id: CARD,
  requires: { services: { [`${SERVICE}/echo`]: '1.0' } },
  version: '0.2.0-beta',
});

function candidateOf(manifest: ReturnType<typeof manifestOf>): PluginCandidate {
  return {
    manifest,
    attachment: {
      name: pluginPackageNameOf(manifest.id, manifest.version),
      size: PACKAGE_BYTES.length,
      sha256: 'b'.repeat(64),
    },
    publishedAt: PUBLISHED_AT,
  };
}

function entriesOf(candidates: PluginCandidate[], apps: AppEntry[]) {
  return pluginEntriesOf({ candidates, apps });
}

describe('总清单的插件条目（需求 0249）', () => {
  test('条目合 pluginEntrySchema；每个通道一条，release 是 null；requires.plugins 从同一次算出的条目推', () => {
    const plugins = entriesOf(
      [candidateOf(SERVICE_MANIFEST), candidateOf(CARD_MANIFEST)],
      [BEFORE_HOST_LEVELS, LEVEL_TWO],
    );
    expect(Object.keys(plugins).toSorted()).toEqual([SERVICE, CARD]);
    for (const channels of Object.values(plugins)) {
      expect(pluginEntrySchema.parse(channels.beta)).toEqual(channels.beta);
      expect(channels.release).toBeNull();
    }
    expect(plugins[CARD]?.beta.requires.plugins).toEqual({
      [SERVICE]: { minVersion: '0.3.0-beta', optional: false },
    });
    expect(plugins[SERVICE]?.beta).toMatchObject({
      version: '0.3.0-beta',
      tag: pluginTagOf(SERVICE, '0.3.0-beta'),
      publishedAt: PUBLISHED_AT,
      kind: 'system',
      files: { any: { ...candidateOf(SERVICE_MANIFEST).attachment, fingerprint: 'fp-test' } },
    });
  });

  test('minApp 两级算：要 page 看 pluginApi、要 host 看 hostPluginApi，取两边都够的最早一版；软件版本给的顺序不影响', () => {
    const pageOnly = manifestOf({ id: 'tester.page', pluginApi: { page: 2 } });
    const hostOnly = manifestOf({ id: 'tester.host', pluginApi: { host: 2 }, parts: ['host'] });
    const both = manifestOf({ id: 'tester.both', pluginApi: { host: 3, page: 3 } });
    const plugins = entriesOf(
      [candidateOf(pageOnly), candidateOf(hostOnly), candidateOf(both)],
      [LEVEL_THREE, BEFORE_HOST_LEVELS, LEVEL_TWO],
    );
    expect(plugins['tester.page']?.beta.minApp).toBe('0.1.0-beta');
    expect(plugins['tester.host']?.beta.minApp).toBe('0.1.0-beta');
    expect(plugins['tester.both']?.beta.minApp).toBe('0.2.0-beta');
  });

  test('要的级别比软件还认的最老一级还老：这个软件版本不够；只有这种版本时插件不进', () => {
    const levelTwo = manifestOf({ id: 'tester.page', pluginApi: { page: 2 } });
    expect(entriesOf([candidateOf(levelTwo)], [LEVEL_THREE])).toEqual({});
    expect(
      entriesOf([candidateOf(levelTwo)], [LEVEL_THREE, LEVEL_TWO])['tester.page']?.beta.minApp,
    ).toBe(LEVEL_TWO.version);
  });

  test('没有 hostPluginApi 的软件版本装不了要 host 的插件，哪怕级别是 1', () => {
    const hostLevelOne = manifestOf({ id: 'tester.host', pluginApi: { host: 1 }, parts: ['host'] });
    const pageLevelOne = manifestOf({ id: 'tester.page', pluginApi: { page: 1 } });
    const plugins = entriesOf(
      [candidateOf(hostLevelOne), candidateOf(pageLevelOne)],
      [BEFORE_HOST_LEVELS, LEVEL_TWO],
    );
    expect(plugins['tester.host']).toBeUndefined();
    expect(plugins['tester.page']?.beta.minApp).toBe('0.0.1-beta');
  });

  test('算不出 minApp 的插件这次不进总清单，别的照常；硬依赖它的也跟着不进，可选依赖它的照进', () => {
    const tooNew = manifestOf({
      id: SERVICE,
      kind: 'system',
      pluginApi: { host: 9 },
      parts: ['host'],
      registrations: SERVICE_MANIFEST.registrations,
      version: '0.3.0-beta',
    });
    const softUser = manifestOf({
      id: 'tester.soft',
      requires: { services: { [`${SERVICE}/echo`]: { version: '1.0', optional: true } } },
    });
    const plugins = entriesOf(
      [candidateOf(tooNew), candidateOf(CARD_MANIFEST), candidateOf(softUser)],
      [LEVEL_TWO],
    );
    expect(Object.keys(plugins)).toEqual(['tester.soft']);
    expect(plugins['tester.soft']?.beta.requires.plugins).toEqual({});
  });

  test('一个软件版本都没有：插件都不进，plugins 是空的，不失败', () => {
    expect(entriesOf([candidateOf(SERVICE_MANIFEST)], [])).toEqual({});
  });
});

/** 照流水线发一条插件 release：包和产物清单两个附件。 */
function seedPlugin(
  store: FakeReleaseStore,
  manifest: ReturnType<typeof manifestOf>,
  files: Readonly<Record<string, Buffer | string>> = {},
): void {
  store.seed({
    tag: pluginTagOf(manifest.id, manifest.version),
    targetCommit: manifest.build.commit,
    isPrerelease: true,
    files: {
      [pluginPackageNameOf(manifest.id, manifest.version)]: PACKAGE_BYTES,
      [pluginManifestNameOf(manifest.id, manifest.version)]: JSON.stringify(manifest),
      ...files,
    },
  });
}

function serviceAt(version: string) {
  return manifestOf({ ...SERVICE_MANIFEST, version });
}

function withdrawn(tag: string) {
  return { tag, reason: '有问题', at: '2026-12-12T09:00:00+08:00' };
}

describe('每个插件取哪一版（需求 0249）', () => {
  test('已发布、没撤回、版本最高的那一版；附件信息里的 sha256 取 GitHub 的 digest，发布时间取 release 的', async () => {
    const store = await fakeReleaseStore();
    seedPlugin(store, serviceAt('0.0.0-beta'));
    seedPlugin(store, serviceAt('0.1.0-beta'));
    store.seed({
      tag: pluginTagOf(SERVICE, '0.2.0-beta'),
      targetCommit: 'abcd1234',
      isPrerelease: true,
      isDraft: true,
      files: {},
    });
    const releases = await store.list();
    const [candidate, ...others] = await readPublishedPlugins({
      store,
      releases,
      withdrawals: [],
    });
    expect(others).toEqual([]);
    expect(candidate?.manifest.version).toBe('0.1.0-beta');
    expect(candidate?.attachment).toEqual({
      name: pluginPackageNameOf(SERVICE, '0.1.0-beta'),
      size: PACKAGE_BYTES.length,
      sha256: createHash('sha256').update(PACKAGE_BYTES).digest('hex'),
    });
    const published = releases.find(
      (release) => release.tag === pluginTagOf(SERVICE, '0.1.0-beta'),
    );
    expect(candidate?.publishedAt).toBe(published?.publishedAt);
    expect(candidate?.publishedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  test('撤回以后回到前一个没撤回的版本，全撤回就没有这个插件', async () => {
    const store = await fakeReleaseStore();
    seedPlugin(store, serviceAt('0.0.0-beta'));
    seedPlugin(store, serviceAt('0.1.0-beta'));
    const releases = await store.list();
    const newest = withdrawn(pluginTagOf(SERVICE, '0.1.0-beta'));
    const oldest = withdrawn(pluginTagOf(SERVICE, '0.0.0-beta'));
    const afterOne = await readPublishedPlugins({ store, releases, withdrawals: [newest] });
    expect(afterOne.map((candidate) => candidate.manifest.version)).toEqual(['0.0.0-beta']);
    expect(await readPublishedPlugins({ store, releases, withdrawals: [newest, oldest] })).toEqual(
      [],
    );
  });

  test('最高那一版读不出（没有 digest、产物清单坏了或写的是别的版本）：这个插件这次不进，不退到更旧的，别的插件照常', async () => {
    const store = await fakeReleaseStore();
    seedPlugin(store, serviceAt('0.0.0-beta'));
    seedPlugin(store, serviceAt('0.1.0-beta'));
    seedPlugin(store, CARD_MANIFEST);
    const listed = await store.list();
    // 2025 年 6 月以前传的附件，GitHub 不给 digest
    const withoutDigest = listed.map((release) => ({
      ...release,
      assets: release.assets.map((asset) => ({ ...asset, digest: null })),
    }));
    expect(await readPublishedPlugins({ store, releases: withoutDigest, withdrawals: [] })).toEqual(
      [],
    );

    const brokenStore = await fakeReleaseStore();
    seedPlugin(brokenStore, serviceAt('0.0.0-beta'));
    seedPlugin(brokenStore, serviceAt('0.1.0-beta'), {
      [pluginManifestNameOf(SERVICE, '0.1.0-beta')]: '不是 JSON',
    });
    seedPlugin(brokenStore, CARD_MANIFEST);
    const broken = await readPublishedPlugins({
      store: brokenStore,
      releases: await brokenStore.list(),
      withdrawals: [],
    });
    expect(broken.map((candidate) => candidate.manifest.id)).toEqual([CARD]);

    const mismatchedStore = await fakeReleaseStore();
    seedPlugin(mismatchedStore, serviceAt('0.1.0-beta'), {
      [pluginManifestNameOf(SERVICE, '0.1.0-beta')]: JSON.stringify(serviceAt('0.0.0-beta')),
    });
    expect(
      await readPublishedPlugins({
        store: mismatchedStore,
        releases: await mismatchedStore.list(),
        withdrawals: [],
      }),
    ).toEqual([]);
  });
});

describe('撤回软件的一版会掉出总清单的插件（需求 0268）', () => {
  test('只剩那一版够用的会掉；还有别的没撤回的版本够用的不掉', () => {
    const page3 = manifestOf({ id: 'tester.page-three', pluginApi: { page: 3 } });
    const page2 = manifestOf({ id: 'tester.page-two', pluginApi: { page: 2 } });
    const plugins = [candidateOf(page3), candidateOf(page2)];
    const apps = [LEVEL_TWO, LEVEL_THREE];
    const droppedBy = (tag: string) =>
      pluginsDroppedByWithdrawing({ apps, plugins, withdrawals: [], tag }).map(
        ({ manifest }) => manifest.id,
      );
    expect(droppedBy(LEVEL_THREE.tag)).toEqual(['tester.page-three']);
    expect(droppedBy(LEVEL_TWO.tag)).toEqual(['tester.page-two']);
  });

  test('软件这一版两边的级别够不够：要哪一边才看哪一边', () => {
    expect(supportsPluginApi(LEVEL_THREE, { page: 3 })).toBe(true);
    expect(supportsPluginApi(LEVEL_THREE, { page: 2 })).toBe(false);
    expect(supportsPluginApi(BEFORE_HOST_LEVELS, { host: 2 })).toBe(false);
  });
});
