import type { PluginEntry } from '@openatelier/protocol';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { indexFixture } from '../../updates/release-index-testing.ts';
import { emptyInstalled } from '../store/installed-record.ts';
import { installedWith, pluginEntryOf, TEST_HOST } from './market-testing.ts';
import { latestPluginOf, PluginCatalog } from './plugin-catalog.ts';

const SERVICE = 'openatelier.test-echo';
const CARD = 'openatelier.test-echo-card';

function channels(beta: unknown, release: unknown = null): { beta: unknown; release: unknown } {
  return { beta, release };
}

describe('能不能装（latestPluginOf）', () => {
  const context = { host: TEST_HOST, installed: emptyInstalled(), offered: new Map() };
  const blockOf = (changes: Partial<PluginEntry>) =>
    latestPluginOf(pluginEntryOf(CARD, '0.1.0-beta', changes), context).blockedBy;

  test('都够：能装，能力按风险从高到低排，大小取这台机器的包', () => {
    const entry = pluginEntryOf(CARD, '0.1.0-beta', {
      capabilities: [
        { text: { 'zh-CN': '低', en: 'low' }, risk: 'low' },
        { text: { 'zh-CN': '高', en: 'high' }, risk: 'high' },
        { text: { 'zh-CN': '中', en: 'mid' }, risk: 'mid' },
      ],
      files: {
        any: { name: 'a.oaplugin', size: 1, sha256: 'a'.repeat(64), fingerprint: 'f' },
        'darwin-arm64': { name: 'b.oaplugin', size: 2, sha256: 'b'.repeat(64), fingerprint: 'f' },
      },
    });
    const latest = latestPluginOf(entry, context);
    expect(latest).toMatchObject({ version: '0.1.0-beta', isInstallable: true, size: 2 });
    expect(latest.blockedBy).toBeUndefined();
    expect(latest.capabilities.map((line) => line.risk)).toEqual(['high', 'mid', 'low']);
    // 新版本要的系统插件跟着这一版走（详情「新版本」那一节写它）
    expect(latest.requires).toEqual({ plugins: entry.requires.plugins });
  });

  test('接口级别比本机最老的还老：要更新插件；比本机最新的还新：要更新软件', () => {
    expect(blockOf({ pluginApi: { host: 1 } })).toEqual({
      code: 'api-too-old',
      params: { side: 'host', built: 1, minimum: 2 },
    });
    expect(blockOf({ pluginApi: { page: 4 } })).toEqual({
      code: 'api-too-new',
      params: { side: 'page', required: 4, available: 3 },
    });
  });

  test('minApp 比本机新：要先更新软件', () => {
    expect(blockOf({ minApp: '1.0.1-beta' })).toEqual({
      code: 'app-too-old',
      params: { minApp: '1.0.1-beta' },
    });
  });

  test('没有给这台机器的包，也没有 any：装不了', () => {
    const files = {
      'linux-x64': { name: 'l.oaplugin', size: 1, sha256: 'c'.repeat(64), fingerprint: 'f' },
    };
    expect(blockOf({ files })).toEqual({
      code: 'no-package-for-platform',
      params: { platform: 'darwin-arm64' },
    });
  });

  test('硬依赖的系统插件：装着够版本、总清单里有够版本都算有；都没有才挡；可选的不挡', () => {
    const requires = {
      services: {},
      plugins: { [SERVICE]: { minVersion: '0.2.0-beta', optional: false } },
    };
    const entry = pluginEntryOf(CARD, '0.2.0-beta', { requires });
    const missing = {
      code: 'missing-system-plugin',
      params: { id: SERVICE, minVersion: '0.2.0-beta' },
    };
    expect(latestPluginOf(entry, context).blockedBy).toEqual(missing);
    const tooOld = installedWith({ [SERVICE]: '0.1.0-beta' });
    expect(latestPluginOf(entry, { ...context, installed: tooOld }).blockedBy).toEqual(missing);
    const installed = installedWith({ [SERVICE]: '0.2.0-beta' });
    expect(latestPluginOf(entry, { ...context, installed }).isInstallable).toBe(true);
    const offered = new Map([[SERVICE, pluginEntryOf(SERVICE, '0.2.0-beta')]]);
    expect(latestPluginOf(entry, { ...context, offered }).isInstallable).toBe(true);
    const optional = pluginEntryOf(CARD, '0.2.0-beta', {
      requires: {
        services: {},
        plugins: { [SERVICE]: { minVersion: '0.2.0-beta', optional: true } },
      },
    });
    expect(latestPluginOf(optional, context).isInstallable).toBe(true);
  });
});

describe('检索（PluginCatalog，需求 0244）', () => {
  let fixture: Awaited<ReturnType<typeof indexFixture>>;
  beforeEach(async () => {
    fixture = await indexFixture();
  });
  afterEach(async () => {
    await fixture.close();
  });

  const warn = vi.fn<(...args: unknown[]) => void>();
  afterEach(() => warn.mockReset());

  function catalogOf(feed = fixture.createFeed(), channel: 'alpha' | 'beta' = 'beta') {
    const catalog = new PluginCatalog({ feed, channel, host: TEST_HOST, logger: { warn } });
    catalog.start();
    return { feed, catalog };
  }

  test('坏一条只丢这一条、记一次诊断；没在这个通道发过的不算坏；软件照常拿到总清单（验收 36）', async () => {
    const { feed, catalog } = catalogOf();
    fixture.publish({
      plugins: {
        [SERVICE]: channels(pluginEntryOf(SERVICE, '0.1.0-beta', { kind: 'system' })),
        [CARD]: channels(pluginEntryOf(CARD, '0.1.0-beta')),
        'openatelier.future': channels({
          ...pluginEntryOf('openatelier.future', '0.1.0-beta'),
          kind: 'future-kind',
        }),
        'openatelier.half': channels({ version: '0.1.0-beta' }),
        'openatelier.bad-version': channels(pluginEntryOf('openatelier.bad-version', 'v1')),
        'openatelier.not-two-slots': 'beta',
        'openatelier.release-only': channels(
          null,
          pluginEntryOf('openatelier.release-only', '1.0.0'),
        ),
      },
    });
    const app = vi.fn<() => void>();
    feed.subscribe(app);
    expect(await feed.check()).toMatchObject({ ok: true });
    expect(app).toHaveBeenCalledOnce();
    expect([...catalog.entries().keys()]).toEqual([SERVICE, CARD]);
    expect(warn.mock.calls.map((call) => call[2])).toEqual([
      'openatelier.future',
      'openatelier.half',
      'openatelier.bad-version',
      'openatelier.not-two-slots',
    ]);
    await feed.check();
    expect(warn).toHaveBeenCalledTimes(4);
  });

  test('列表那半：最新一版按本机算好、新版本、跳过的、撤回（验收 3、9 的列表那半）', async () => {
    const { feed, catalog } = catalogOf();
    fixture.publish({
      plugins: { [SERVICE]: channels(pluginEntryOf(SERVICE, '0.1.0-beta', { kind: 'system' })) },
    });
    await feed.check();
    const installed = installedWith({ [SERVICE]: '0.1.0-beta' });
    expect(catalog.latestOf(SERVICE, installed)).toMatchObject({
      version: '0.1.0-beta',
      isInstallable: true,
    });
    expect(catalog.latestOf(CARD, installed)).toBeNull();
    expect(catalog.hasUpdate(SERVICE, installed)).toBe(false);
    const changed = vi.fn<() => void>();
    catalog.onChange(changed);
    fixture.publish({
      sequence: 2,
      plugins: { [SERVICE]: channels(pluginEntryOf(SERVICE, '0.2.0-beta', { kind: 'system' })) },
      withdrawn: {
        app: [],
        plugins: {
          [SERVICE]: [{ version: '0.1.0-beta', reason: '坏了', at: '2026-12-11T01:00:00.000Z' }],
        },
      },
    });
    await feed.check();
    expect(changed).toHaveBeenCalled();
    expect(catalog.hasUpdate(SERVICE, installed)).toBe(true);
    expect(catalog.withdrawalOf(SERVICE, '0.1.0-beta')).toEqual({
      reason: '坏了',
      at: '2026-12-11T01:00:00.000Z',
    });
    expect(catalog.withdrawalOf(SERVICE, '0.2.0-beta')).toBeUndefined();
    const skipped = {
      ...installed,
      plugins: Object.fromEntries(
        Object.entries(installed.plugins).map(([id, plugin]) => [
          id,
          { ...plugin, skipped: '0.2.0-beta' },
        ]),
      ),
    };
    expect(catalog.hasUpdate(SERVICE, skipped)).toBe(false);
    expect(catalog.hasUpdate(CARD, installed)).toBe(false);
  });

  test('拉总清单的情况：拉的时候 isChecking、拉完写时间和序号；失败带种类，上一份照用', async () => {
    const { feed, catalog } = catalogOf();
    expect(catalog.indexStatus()).toEqual({ fetchedAt: null, sequence: null, isChecking: false });
    expect(catalog.hasUsableIndex()).toBe(false);
    fixture.publish({ plugins: { [CARD]: channels(pluginEntryOf(CARD, '0.1.0-beta')) } });
    const seen: boolean[] = [];
    catalog.onChange(() => seen.push(catalog.indexStatus().isChecking));
    fixture.timers.advance(1000);
    await feed.check();
    // 开始拉、结果到了（这时还在这一轮里）、这一轮收尾
    expect(seen).toEqual([true, true, false]);
    expect(catalog.indexStatus()).toEqual({
      fetchedAt: new Date(1000).toISOString(),
      sequence: 1,
      isChecking: false,
    });
    fixture.fake.publishWithAssets({ tag: 'index-2' }, { 'index.json': Buffer.from('{}') });
    await feed.check();
    expect(catalog.indexStatus()).toMatchObject({
      sequence: 1,
      error: { kind: 'http', status: 404 },
    });
    expect(catalog.entries().has(CARD)).toBe(true);
    expect(catalog.hasUsableIndex()).toBe(true);
  });

  test('离线：用共用检查存的上一份，写上次的时间（验收 3 的离线那半）', async () => {
    const { feed } = catalogOf();
    fixture.publish({ plugins: { [CARD]: channels(pluginEntryOf(CARD, '0.1.0-beta')) } });
    fixture.timers.advance(1000);
    await feed.check();
    feed.stop();
    // 新起的共用检查只读盘上存的那份，不联网（第一次检查在 5 秒后）
    const restored = fixture.createFeed();
    await restored.start();
    const { catalog } = catalogOf(restored);
    expect(catalog.entries().has(CARD)).toBe(true);
    expect(catalog.indexStatus()).toMatchObject({
      fetchedAt: new Date(1000).toISOString(),
      sequence: 1,
    });
  });

  test('开发版、alpha 没有总清单：检索结果一直是空的', async () => {
    const none = new PluginCatalog({
      feed: undefined,
      channel: 'beta',
      host: TEST_HOST,
      logger: { warn },
    });
    none.start();
    expect(none.entries().size).toBe(0);
    expect(none.hasUsableIndex()).toBe(false);
    expect(none.indexStatus()).toEqual({ fetchedAt: null, sequence: null, isChecking: false });
    const { feed, catalog } = catalogOf(fixture.createFeed(), 'alpha');
    fixture.publish({ plugins: { [CARD]: channels(pluginEntryOf(CARD, '0.1.0-beta')) } });
    await feed.check();
    expect(catalog.entries().size).toBe(0);
  });
});
