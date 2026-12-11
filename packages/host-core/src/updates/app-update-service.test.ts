import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type AppEntry, type AppUpdateState } from '@openatelier/protocol';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppUpdateService } from './app-update-service.ts';
import { delayedIndexSource } from './delayed-index-testing.ts';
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
  let slow: Awaited<ReturnType<typeof delayedIndexSource>> | undefined;

  beforeEach(async () => {
    fixture = await indexFixture();
    slow = undefined;
    feed = fixture.createFeed();
    const applications = join(fixture.home, '应用 程序');
    await mkdir(join(applications, `${APP_NAME}.app`), { recursive: true });
    service = new AppUpdateService({
      home: fixture.home,
      appVersion: CURRENT,
      timers: fixture.timers,
      log: fixture.options.log,
      settings: {
        feed,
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
    await slow?.close();
    await fixture.close();
  });

  async function delayIndex() {
    slow = await delayedIndexSource(fixture.fake.baseUrl);
    fixture.options.source.baseUrl = slow.baseUrl;
    return slow;
  }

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

  test('只有安装确认在等：10 秒中止，迟到成功也不改软件状态或状态文件，下一次能重新检查', async () => {
    fixture.publish();
    await service.check(true);
    const state = service.state();
    const stateFile = join(fixture.home, 'app-updates/state.json');
    const saved = await readFile(stateFile, 'utf8');
    fixture.publish({ sequence: 2, app: { beta: appEntry(NEXT), release: null } });
    const delayed = await delayIndex();
    const confirming = service.confirmInstall(NEXT);
    await expect.poll(delayed.pending).toBe(2);
    fixture.timers.advance(10_000);
    expect(await confirming).toMatchObject({ verdict: 'unreachable' });
    delayed.release();
    await expect.poll(delayed.sent).toBe(2);
    expect(service.state()).toEqual(state);
    expect(await readFile(stateFile, 'utf8')).toBe(saved);
    expect(feed.latest()?.index.sequence).toBe(1);
    await service.check(true);
    expect(delayed.sent()).toBe(4);
    expect(service.state()).toMatchObject({ phase: 'available', release: { version: NEXT } });
  });

  test('确认超时时还有手动检查在等：不中止共用请求，手动检查仍拿到成功结果', async () => {
    fixture.publish({ app: { beta: appEntry(NEXT), release: null } });
    const delayed = await delayIndex();
    const checking = feed.check({ isManual: true });
    const confirming = service.confirmInstall(NEXT);
    await expect.poll(delayed.pending).toBe(2);
    fixture.timers.advance(10_000);
    expect(await confirming).toMatchObject({ verdict: 'unreachable' });
    delayed.release();
    expect(await checking).toMatchObject({ ok: true });
    expect(delayed.sent()).toBe(2);
    expect(service.state().phase).toBe('available');
  });

  test('手动检查拉取期间安装位置变只读：通知时仍核位置，不让新版本覆盖 blocked', async () => {
    fixture.publish({ app: { beta: appEntry(NEXT), release: null } });
    const delayed = await delayIndex();
    const checking = service.check(true);
    await expect.poll(delayed.pending).toBe(2);
    const applications = join(fixture.home, '应用 程序');
    await chmod(applications, 0o555);
    try {
      delayed.release();
      await checking;
      expect(service.state()).toMatchObject({ phase: 'blocked', blockedBy: 'notWritable' });
    } finally {
      await chmod(applications, 0o700);
    }
  });

  test('定时检查也是无时限的等待者：确认超时不打断它，结束后还会排下一次', async () => {
    fixture.publish({ app: { beta: appEntry(NEXT), release: null } });
    const delayed = await delayIndex();
    await feed.start();
    fixture.timers.advance(5000);
    const confirming = service.confirmInstall(NEXT);
    await expect.poll(delayed.pending).toBe(2);
    fixture.timers.advance(10_000);
    expect(await confirming).toMatchObject({ verdict: 'unreachable' });
    delayed.release();
    await expect.poll(() => service.state().phase).toBe('available');
    await expect.poll(() => fixture.timers.pendingCount()).toBe(1);
    fixture.timers.advance(14_400_000);
    await feed.check();
    expect(delayed.sent()).toBe(4);
  });

  test('9.5 秒内拉完、通知跨过 10 秒：不再超时，确认结论与软件状态一致', async () => {
    fixture.publish({ app: { beta: appEntry(NEXT), release: null } });
    const delayed = await delayIndex();
    const entered = Promise.withResolvers<void>();
    const notification = Promise.withResolvers<void>();
    feed.subscribe(async () => {
      entered.resolve();
      await notification.promise;
    });
    let hasConfirmed = false;
    const confirming = service.confirmInstall(CURRENT).then((result) => {
      hasConfirmed = true;
      return result;
    });
    await expect.poll(delayed.pending).toBe(2);
    fixture.timers.advance(9500);
    delayed.release();
    await entered.promise;
    fixture.timers.advance(500);
    expect(fixture.timers.pendingCount()).toBe(0);
    expect(hasConfirmed).toBe(false);
    notification.resolve();
    expect(await confirming).toMatchObject({ verdict: 'newer' });
    expect(service.state()).toMatchObject({ phase: 'available', release: { version: NEXT } });
    const restored = fixture.createFeed();
    await restored.start();
    expect(restored.latest()?.checkedAt).toBe(feed.latest()?.checkedAt);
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
