import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { type AppEntry, type AppUpdateState } from '@openatelier/protocol';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppUpdateService } from './app-update-service.ts';
import { indexFixture, INDEX_TIME } from './release-index-testing.ts';

const CURRENT = '0.0.1-beta';
const NEXT = '0.0.2-beta';
const APP_NAME = 'OpenAtelier Beta';
const ZIP_BYTES = Buffer.from('下载中保持原状态，核包前取消');

function appEntry(version: string): AppEntry {
  return {
    version,
    tag: `app-v${version}`,
    commit: '1a2b3c4d',
    publishedAt: INDEX_TIME,
    minimumOS: '1.0',
    pluginApi: { level: 1, minLevel: 1 },
    dataFormats: { canvas: 1 },
    changes: [],
    files: {
      [`${process.platform}-${process.arch}`]: {
        name: 'app.zip',
        size: ZIP_BYTES.length,
        sha256: createHash('sha256').update(ZIP_BYTES).digest('hex'),
      },
    },
  };
}

describe('软件订共用检查（0240）', () => {
  let fixture: Awaited<ReturnType<typeof indexFixture>>;
  let service: AppUpdateService;
  let feed: ReturnType<typeof fixture.createFeed>;
  let states: AppUpdateState[];

  beforeEach(async () => {
    fixture = await indexFixture();
    feed = fixture.createFeed();
    const applications = join(fixture.home, '应用 程序');
    await mkdir(join(applications, `${APP_NAME}.app`), { recursive: true });
    service = new AppUpdateService({
      home: fixture.home,
      appVersion: CURRENT,
      timers: fixture.timers,
      feed,
      log: fixture.options.log,
      settings: {
        proxy: undefined,
        context: {
          baseUrl: fixture.fake.baseUrl,
          indexPublicKey: fixture.options.source.publicKey,
          appName: APP_NAME,
          appBundle: join(applications, `${APP_NAME}.app`),
          bundleId: 'com.wolffycode.openatelier.beta',
          certificateSha1: '00112233445566778899AABBCCDDEEFF00112233',
        },
      },
    });
    await service.start();
    states = [];
    service.onChange((state) => {
      states.push(state);
    });
  });
  afterEach(async () => {
    service.stop();
    await fixture.close();
  });

  test('插件入口手动检查也通知软件；坏的插件条目不妨碍 0.0.1-beta 发现新版本', async () => {
    fixture.publish({
      app: { beta: appEntry(NEXT), release: null },
      plugins: { bad: { kind: 'future' } },
    });
    await feed.check({ isManual: true });
    expect(service.state()).toMatchObject({
      phase: 'available',
      current: CURRENT,
      release: { version: NEXT },
    });
    expect(fixture.fake.downloads).toHaveLength(2);
  });

  test('定时无新版本保持空闲、失败不打扰；手动检查显示结果，安装确认失败不重复改状态', async () => {
    fixture.publish();
    await feed.check({ isManual: false });
    expect(service.state().phase).toBe('idle');
    await service.check(true);
    expect(service.state().phase).toBe('upToDate');
    fixture.fake.deleteRelease('index-1');
    await feed.check({ isManual: false });
    expect(service.state().phase).toBe('upToDate');
    await service.check(true);
    expect(service.state()).toMatchObject({ phase: 'failed', problem: '还没有发布过的清单' });
    const before = states.length;
    expect(await service.confirmInstall(NEXT)).toMatchObject({ verdict: 'unreachable' });
    expect(states).toHaveLength(before);
  });

  test('安装前确认和进行中的手动检查只拉一份；新版本、撤回结论仍正确', async () => {
    fixture.publish({ app: { beta: appEntry(NEXT), release: null } });
    const check = feed.check({ isManual: true });
    expect(await service.confirmInstall(CURRENT)).toMatchObject({ verdict: 'newer' });
    await check;
    expect(fixture.fake.downloads).toHaveLength(2);
    expect(service.state().release?.version).toBe(NEXT);
    fixture.publish({
      sequence: 2,
      withdrawn: { app: [{ version: NEXT, reason: '有错', at: INDEX_TIME }], plugins: {} },
    });
    expect(await service.confirmInstall(NEXT)).toEqual({ verdict: 'withdrawn', reason: '有错' });
    expect(service.state().phase).toBe('idle');
  });

  test('自动检查已经在通知时再点手动检查，仍给手动检查的答复', async () => {
    fixture.publish();
    const gate = Promise.withResolvers<void>();
    const notifying = Promise.withResolvers<void>();
    const dispose = feed.subscribe(async () => {
      notifying.resolve();
      await gate.promise;
    });
    const automatic = feed.check();
    await notifying.promise;
    await expect.poll(() => service.state().lastCheckedAt).toBeDefined();
    const manual = service.check(true);
    await expect.poll(() => service.state().phase).toBe('checking');
    dispose();
    gate.resolve();
    await Promise.all([automatic, manual]);
    expect(service.state().phase).toBe('upToDate');
  });

  test('安装前确认在共用请求上最多等 10 秒；超时后停止不会留下订阅通知', async () => {
    fixture.publish();
    fixture.fake.stallNextDownload(1);
    const confirming = service.confirmInstall(NEXT);
    await expect.poll(() => fixture.fake.downloads.length).toBe(2);
    fixture.timers.advance(10_000);
    expect(await confirming).toEqual({ verdict: 'unreachable', reason: '检查超时，稍后再试' });
    service.stop();
    feed.stop();
    expect(states).toHaveLength(0);
  });

  test('下载中软件不查、共用检查继续；新清单不打断下载，取消后回原来的版本', async () => {
    fixture.fake.publishWithAssets(
      { tag: `app-v${NEXT}`, isPrerelease: true },
      { 'app.zip': ZIP_BYTES },
    );
    fixture.publish({ app: { beta: appEntry(NEXT), release: null } });
    await service.check(true);
    fixture.fake.stallNextDownload(1);
    const downloading = service.download();
    await service.check(true);
    expect(fixture.fake.downloads.filter((entry) => entry.name === 'index.json')).toHaveLength(1);
    await expect.poll(() => fixture.fake.downloads.length).toBe(3);
    expect(service.state().phase).toBe('downloading');
    await service.check(true);
    expect(fixture.fake.downloads).toHaveLength(3);
    fixture.publish({ sequence: 2, app: { beta: appEntry('0.0.3-beta'), release: null } });
    await feed.check({ isManual: true });
    expect(feed.latest()?.index.sequence).toBe(2);
    expect(service.state()).toMatchObject({ phase: 'downloading', release: { version: NEXT } });
    service.cancelDownload();
    await downloading;
    expect(service.state()).toMatchObject({ phase: 'available', release: { version: NEXT } });
  });
});
