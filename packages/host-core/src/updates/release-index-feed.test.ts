import { generateKeyPairSync } from 'node:crypto';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ReleaseIndexFeed, type ReleaseIndexCheck } from './release-index-feed.ts';
import { indexFixture } from './release-index-testing.ts';

/** 一个确定没人听的本机端口：先听上、拿到号再关掉。 */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === 'string') {
    throw new Error('拿不到端口');
  }
  return address.port;
}

describe('共用的总清单检查（0240）', () => {
  let fixture: Awaited<ReturnType<typeof indexFixture>>;
  beforeEach(async () => {
    fixture = await indexFixture();
  });
  afterEach(async () => {
    await fixture.close();
  });

  test('启动 5 秒检查、此后 4 小时；stop 后不重排，重复 start 也不多排', async () => {
    const feed = fixture.createFeed();
    fixture.publish();
    await Promise.all([feed.start(), feed.start()]);
    fixture.timers.advance(4999);
    expect(fixture.fake.downloads).toHaveLength(0);
    fixture.timers.advance(1);
    await feed.check();
    expect(fixture.fake.downloads).toHaveLength(2);
    fixture.timers.advance(14_399_999);
    expect(fixture.fake.downloads).toHaveLength(2);
    fixture.timers.advance(1);
    await feed.check();
    expect(fixture.fake.downloads).toHaveLength(4);
    feed.stop();
    fixture.timers.advance(14_400_000);
    expect(fixture.timers.pendingCount()).toBe(0);
    expect(await feed.check()).toMatchObject({ ok: false });
    expect(fixture.fake.downloads).toHaveLength(4);
  });

  test('手动、自动、安装确认只拉一份；一个订阅者抛错不影响其余订阅者，退订生效', async () => {
    const feed = fixture.createFeed();
    const index = fixture.publish({ plugins: { broken: { beta: { kind: 'future-kind' } } } });
    const app = vi.fn<(check: ReleaseIndexCheck) => void>();
    const plugins = vi.fn<(check: ReleaseIndexCheck) => void>();
    const dispose = feed.subscribe(app);
    feed.subscribe(() => {
      throw new Error('订阅者出错');
    });
    feed.subscribe(plugins);
    const results = await Promise.all([
      feed.check({ isManual: false }),
      feed.check({ isManual: true }),
      feed.check({ timeoutMs: 10_000 }),
    ]);
    expect(results).toEqual([results[0], results[0], results[0]]);
    expect(results[0]).toEqual({ ok: true, index });
    expect(fixture.fake.downloads).toHaveLength(2);
    expect(app).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ isManual: true }));
    expect(plugins.mock.calls).toEqual(app.mock.calls);
    expect(fixture.logs).toEqual(['总清单订阅者处理失败：订阅者出错']);
    expect(feed.latest()?.index).toEqual(index);
    dispose();
    await feed.check();
    expect(app).toHaveBeenCalledTimes(1);
    expect(plugins).toHaveBeenCalledTimes(2);
    expect(fixture.timers.pendingCount()).toBe(0);
  });

  test('中文空格目录：缓存原始字节和签名；重启无网络也能读出核过的清单和时间', async () => {
    const feed = fixture.createFeed();
    const index = fixture.publish();
    fixture.timers.advance(1000);
    await feed.check();
    feed.stop();
    const restored = fixture.createFeed();
    await restored.start();
    expect(restored.latest()).toEqual({ index, checkedAt: new Date(1000).toISOString() });
    expect(fixture.fake.downloads).toHaveLength(2);
    const cached = JSON.parse(
      await readFile(join(fixture.home, 'updates/index-cache.json'), 'utf8'),
    );
    expect(JSON.parse(Buffer.from(cached.index, 'base64').toString())).toEqual(index);
    expect(JSON.parse(Buffer.from(cached.signature, 'base64').toString()).format).toBe(1);
  });

  test('签名不对和序号回退都不替换上一份缓存；联网恢复后继续成功', async () => {
    const feed = fixture.createFeed();
    fixture.publish();
    const good = fixture.publish({ sequence: 2 });
    await feed.check();
    const { privateKey } = generateKeyPairSync('ed25519');
    fixture.publish(
      { sequence: 3 },
      privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    );
    expect(await feed.check()).toMatchObject({ ok: false, problem: '清单的签名核不过' });
    fixture.fake.setLatest('index-1');
    expect(await feed.check()).toMatchObject({
      ok: false,
      problem: '拿到的清单比上次的旧，已忽略',
    });
    expect(feed.latest()?.index).toEqual(good);
    const restored = fixture.createFeed();
    await restored.start();
    expect(restored.latest()?.index).toEqual(good);
    fixture.publish({ sequence: 4 });
    expect(await feed.check()).toMatchObject({ ok: true, index: { sequence: 4 } });
  });

  test('失败带种类：还没发布、签名文件缺了（带状态码）、签名不对、序号回退、连不上（0244）', async () => {
    const feed = fixture.createFeed();
    expect(await feed.check()).toMatchObject({ ok: false, kind: 'http' });
    fixture.publish();
    fixture.fake.publishWithAssets({ tag: 'index-2' }, { 'index.json': Buffer.from('{}') });
    // 软件更新在浮岛上照这句显示，回了不对的状态码也还是这句（0244 不改软件更新的文案）
    expect(await feed.check()).toMatchObject({
      ok: false,
      kind: 'http',
      status: 404,
      problem: expect.stringMatching(/^网络不通，稍后再试（.* 回了 404）$/),
    });
    const { privateKey } = generateKeyPairSync('ed25519');
    fixture.publish(
      { sequence: 3 },
      privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    );
    expect(await feed.check()).toMatchObject({ ok: false, kind: 'signature' });
    fixture.publish({ sequence: 4 });
    expect(await feed.check()).toMatchObject({ ok: true });
    fixture.fake.setLatest('index-1');
    expect(await feed.check()).toMatchObject({ ok: false, kind: 'stale' });
    const offline = new ReleaseIndexFeed({
      ...fixture.options,
      source: {
        ...fixture.options.source,
        baseUrl: `http://127.0.0.1:${String(await closedPort())}`,
      },
    });
    expect(await offline.check()).toMatchObject({ ok: false, kind: 'network' });
    offline.stop();
  });

  test('检查中 isChecking 为真；开始、拉完各报一次，拉完时结果已经通知过订阅者（0244）', async () => {
    const feed = fixture.createFeed();
    fixture.publish();
    const events: string[] = [];
    feed.subscribe(() => {
      events.push('result');
    });
    const dispose = feed.onCheckingChange((isChecking) => {
      events.push(isChecking ? 'checking' : 'done');
    });
    expect(feed.isChecking()).toBe(false);
    const checking = feed.check();
    expect(feed.isChecking()).toBe(true);
    await checking;
    expect(feed.isChecking()).toBe(false);
    expect(events).toEqual(['checking', 'result', 'done']);
    dispose();
    await feed.check();
    expect(events).toHaveLength(4);
  });

  test.each(['format', 'bytes', 'signature', 'watermark', 'json'])(
    '缓存损坏（%s）当没有，不影响下一次检查',
    async (kind) => {
      const feed = fixture.createFeed();
      fixture.publish();
      await feed.check();
      feed.stop();
      const path = join(fixture.home, 'updates/index-cache.json');
      const saved = JSON.parse(await readFile(path, 'utf8'));
      const changes: Record<string, unknown> = {
        format: 99,
        index: Buffer.from('{}').toString('base64'),
        signature: '',
      };
      const field = { format: 'format', bytes: 'index', signature: 'signature' }[kind];
      if (field !== undefined) {
        saved[field] = changes[field];
      }
      if (kind === 'watermark') {
        await writeFile(
          join(fixture.home, 'updates/index-state.json'),
          JSON.stringify({ format: 1, maxSequence: 2, sha256: 'other' }),
        );
      }
      await writeFile(path, kind === 'json' ? 'not JSON' : JSON.stringify(saved));
      const restored = fixture.createFeed();
      await restored.start();
      expect(restored.latest()).toBeUndefined();
      fixture.publish({ sequence: 3 });
      expect(await restored.check()).toMatchObject({ ok: true });
    },
  );

  test('缓存写不进时检查照常成功、内存更新；重启当没有，目录修好后再保存', async () => {
    const feed = fixture.createFeed();
    fixture.publish();
    await feed.check();
    const path = join(fixture.home, 'updates/index-cache.json');
    await rm(path);
    await mkdir(path);
    fixture.publish({ sequence: 2 });
    expect(await feed.check()).toMatchObject({ ok: true });
    expect(feed.latest()?.index.sequence).toBe(2);
    expect(fixture.logs).toEqual([expect.stringContaining('总清单缓存写不进')]);
    const restored = fixture.createFeed();
    await restored.start();
    expect(restored.latest()).toBeUndefined();
    await rm(path, { recursive: true });
    expect(await feed.check()).toMatchObject({ ok: true, index: { sequence: 2 } });
  });

  test('等待已在进行的检查也只等 10 秒，不取消其他调用者；停掉 Feed 中止网络且不通知', async () => {
    const feed = fixture.createFeed();
    const listener = vi.fn<(check: ReleaseIndexCheck) => void>();
    feed.subscribe(listener);
    fixture.publish();
    fixture.fake.stallNextDownload(1);
    const first = feed.check();
    await expect.poll(() => fixture.fake.downloads.length).toBe(2);
    const bounded = feed.check({ timeoutMs: 10_000 });
    fixture.timers.advance(10_000);
    expect(await bounded).toEqual({ ok: false, kind: 'network', problem: '检查超时，稍后再试' });
    expect(fixture.fake.downloads).toHaveLength(2);
    feed.stop();
    expect(await first).toMatchObject({ ok: false });
    expect(listener).not.toHaveBeenCalled();
    expect(feed.latest()).toBeUndefined();
    expect(fixture.timers.pendingCount()).toBe(0);
  });

  test('缓存读取期间停掉，不会重新启动定时器', async () => {
    const feed = fixture.createFeed();
    const starting = feed.start();
    feed.stop();
    await starting;
    expect(fixture.timers.pendingCount()).toBe(0);
  });
});
