import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { type FakeGitHubReleases, startFakeGitHubReleases } from './fake-github-releases.ts';

const REPOSITORY = 'WolffyCode/OpenAtelier';
const MILLISECONDS_PER_SECOND = 1000;

/** GitHub 给附件算的 digest 的写法。 */
function sha256Of(content: string): string {
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}
const fakes: FakeGitHubReleases[] = [];

afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

async function started(): Promise<FakeGitHubReleases> {
  const fake = await startFakeGitHubReleases(REPOSITORY);
  fakes.push(fake);
  return fake;
}

/** 照流水线的做法发一条：先建草稿、传齐附件、再发布。 */
interface Reply {
  readonly status: number | undefined;
  readonly location: string | undefined;
  readonly body: string;
  readonly isCut: boolean;
}

/** 发一个 GET，不跟跳转；连接被提前断开时 `isCut` 是 true，`body` 是收到的那部分。 */
function get(url: string, range?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const sent = request(url, { headers: range === undefined ? {} : { range } }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        body += chunk;
      });
      const reply = (isCut: boolean) => ({
        status: response.statusCode,
        location: response.headers.location,
        body,
        isCut,
      });
      response.on('end', () => resolve(reply(false)));
      response.on('aborted', () => resolve(reply(true)));
    });
    sent.on('error', reject);
    sent.end();
  });
}

/** 跟着跳转走到附件地址（客户端该有的做法：按请求地址解析 Location）。 */
async function assetUrlOf(url: string): Promise<string> {
  let current = url;
  for (;;) {
    const reply = await get(current);
    if (reply.location === undefined) {
      return current;
    }
    current = new URL(reply.location, current).href;
  }
}

describe('下载路径照 GitHub', () => {
  test('latest/download 跳到 latest 那条 download 的绝对地址，再跳到另一个源上不透明的附件地址', async () => {
    const fake = await started();
    fake.publishWithAssets({ tag: 'index-1' }, { 'index.json': '{"sequence":1}' });
    const releases = `${fake.baseUrl}/${REPOSITORY}/releases`;
    const latest = await get(`${releases}/latest/download/index.json`);
    expect(latest.status).toBe(302);
    expect(latest.location).toBe(`${releases}/download/index-1/index.json`);
    const download = await get(latest.location ?? '');
    expect(download.status).toBe(302);
    const storage = new URL(download.location ?? '');
    expect(storage.origin).not.toBe(new URL(fake.baseUrl).origin);
    expect(storage.pathname).not.toContain('index.json');
    expect(storage.search).not.toBe('');
    expect(await get(storage.href)).toMatchObject({ status: 200, body: '{"sequence":1}' });
    expect(fake.downloads).toEqual([{ tag: 'index-1', name: 'index.json', range: undefined }]);
  });

  test('没有 latest、草稿的附件、没有的文件：404', async () => {
    const fake = await started();
    const releases = `${fake.baseUrl}/${REPOSITORY}/releases`;
    expect((await get(`${releases}/latest/download/index.json`)).status).toBe(404);
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true, isDraft: true });
    fake.uploadAsset('app-v0.1.1-beta', 'a.zip', 'zip');
    expect((await get(`${releases}/download/app-v0.1.1-beta/a.zip`)).status).toBe(404);
    fake.publishRelease('app-v0.1.1-beta');
    expect((await get(`${releases}/download/app-v0.1.1-beta/a.zip`)).status).toBe(302);
    expect((await get(`${releases}/download/app-v0.1.1-beta/b.zip`)).status).toBe(404);
  });

  test('Range：从中间接着发 206，超出 416；可以让下一次下载发一半就断', async () => {
    const fake = await started();
    fake.publishWithAssets(
      { tag: 'app-v0.1.1-beta', isPrerelease: true },
      { 'a.zip': '0123456789' },
    );
    const asset = await assetUrlOf(
      `${fake.baseUrl}/${REPOSITORY}/releases/download/app-v0.1.1-beta/a.zip`,
    );
    expect(await get(asset, 'bytes=4-')).toMatchObject({ status: 206, body: '456789' });
    expect((await get(asset, 'bytes=10-')).status).toBe(416);
    fake.interruptNextDownload(3);
    expect(await get(asset)).toMatchObject({ status: 200, body: '012', isCut: true });
    expect(await get(asset)).toMatchObject({ status: 200, body: '0123456789', isCut: false });
  });

  test('可以让下一次下载发一部分就停住、连接不断，客户端自己放弃', async () => {
    const fake = await started();
    fake.publishWithAssets(
      { tag: 'app-v0.1.1-beta', isPrerelease: true },
      { 'a.zip': '0123456789' },
    );
    const asset = await assetUrlOf(
      `${fake.baseUrl}/${REPOSITORY}/releases/download/app-v0.1.1-beta/a.zip`,
    );
    fake.stallNextDownload(3);
    const firstChunk = await new Promise<string>((resolve, reject) => {
      const sent = request(asset, (response) => {
        response.setEncoding('utf8');
        // 收到第一段就放弃：停住的连接不会自己结束
        response.once('data', (chunk: string) => {
          sent.destroy();
          resolve(chunk);
        });
        response.once('end', () => reject(new Error('停住的下载不该结束')));
      });
      sent.on('error', () => undefined);
      sent.end();
    });
    expect(firstChunk).toBe('012');
    expect(await get(asset)).toMatchObject({ status: 200, body: '0123456789', isCut: false });
  });
});

describe('模型的规矩照 GitHub 和「不可改 release」', () => {
  test('草稿不建 tag，发布了才有；发布以后不能再传附件', async () => {
    const fake = await started();
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true, isDraft: true });
    expect(fake.tags()).toEqual([]);
    fake.publishRelease('app-v0.1.1-beta');
    expect(fake.tags()).toEqual(['app-v0.1.1-beta']);
    expect(() => fake.uploadAsset('app-v0.1.1-beta', 'late.zip', 'x')).toThrow('不能再传附件');
  });

  test('预发布、草稿当不了 latest；新发布的正式版默认就是 latest', async () => {
    const fake = await started();
    fake.publishWithAssets({ tag: 'app-v0.1.1-beta', isPrerelease: true }, {});
    expect(() => fake.setLatest('app-v0.1.1-beta')).toThrow('当不了 latest');
    fake.createRelease({ tag: 'index-2', isDraft: true });
    expect(() => fake.setLatest('index-2')).toThrow('当不了 latest');
    expect(fake.latestTag()).toBeUndefined();
    fake.publishRelease('index-2');
    expect(fake.latestTag()).toBe('index-2');
  });

  test('删了 latest 那条：回落到最近发布的正式 release，tag 还在', async () => {
    const fake = await started();
    fake.publishWithAssets({ tag: 'index-1' }, {});
    fake.publishWithAssets({ tag: 'index-2' }, {});
    fake.deleteRelease('index-2');
    expect(fake.latestTag()).toBe('index-1');
    expect(fake.tags()).toEqual(['index-1', 'index-2']);
    fake.deleteRelease('index-1');
    expect(fake.latestTag()).toBeUndefined();
  });

  test('同一个 tag 不能建两条；有 release 的 tag 删不掉；发布过的 tag 名删了 release、删了 tag 都不能再用', async () => {
    const fake = await started();
    fake.publishWithAssets({ tag: 'index-1' }, {});
    expect(() => fake.createRelease({ tag: 'index-1' })).toThrow('已经有');
    expect(() => fake.deleteTag('index-1')).toThrow('先删 release');
    fake.deleteRelease('index-1');
    expect(() => fake.createRelease({ tag: 'index-1' })).toThrow('不能再用');
    fake.deleteTag('index-1');
    expect(fake.tags()).toEqual([]);
    expect(() => fake.createRelease({ tag: 'index-1' })).toThrow('不能再用');
  });

  test('没发布过的草稿：删掉只删 release（没有 tag 可删），同一个名字能再建', async () => {
    const fake = await started();
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true, isDraft: true });
    fake.deleteRelease('app-v0.1.1-beta');
    expect(() => fake.deleteTag('app-v0.1.1-beta')).toThrow('没有 app-v0.1.1-beta 这个 tag');
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true, isDraft: true });
    expect(fake.releases().map((release) => release.tag)).toEqual(['app-v0.1.1-beta']);
  });

  test('列出来的 release 带着目标提交、发布时间和每个附件的大小、digest（需求 0249）', async () => {
    const fake = await started();
    fake.createRelease({
      tag: 'app-v0.1.1-beta',
      isPrerelease: true,
      isDraft: true,
      targetCommit: '1a2b3c4d',
    });
    fake.uploadAsset('app-v0.1.1-beta', 'a.zip', '0123456789');
    fake.uploadAsset('app-v0.1.1-beta', 'app-entry.json', '{}');
    // GitHub 的发布时间精确到秒：发布前的时间先去掉毫秒再比
    const publishedNoEarlierThan =
      Math.floor(Date.now() / MILLISECONDS_PER_SECOND) * MILLISECONDS_PER_SECOND;
    fake.publishRelease('app-v0.1.1-beta');
    const publishedNoLaterThan = Date.now();
    fake.createRelease({ tag: 'index-1', isDraft: true });
    const [published] = fake.releases();
    const publishedAt = published?.publishedAt ?? '';
    expect(publishedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(Date.parse(publishedAt)).toBeGreaterThanOrEqual(publishedNoEarlierThan);
    expect(Date.parse(publishedAt)).toBeLessThanOrEqual(publishedNoLaterThan);
    expect(fake.releases()).toEqual([
      {
        tag: 'app-v0.1.1-beta',
        isPrerelease: true,
        isDraft: false,
        targetCommit: '1a2b3c4d',
        title: '',
        publishedAt,
        assets: [
          { name: 'a.zip', size: 10, digest: sha256Of('0123456789') },
          { name: 'app-entry.json', size: 2, digest: sha256Of('{}') },
        ],
      },
      {
        tag: 'index-1',
        isPrerelease: false,
        isDraft: true,
        targetCommit: '',
        title: '',
        publishedAt: null,
        assets: [],
      },
    ]);
  });

  test('标题：不给是空串；草稿和发布以后都能改，列出来看得到；没有这条 release 就抛错', async () => {
    const fake = await started();
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true, isDraft: true });
    expect(fake.releases()[0]?.title).toBe('');
    fake.setReleaseTitle('app-v0.1.1-beta', 'OpenAtelier Beta 0.1.1-beta');
    fake.publishRelease('app-v0.1.1-beta');
    fake.setReleaseTitle('app-v0.1.1-beta', '（已撤回）OpenAtelier Beta 0.1.1-beta');
    expect(fake.releases()[0]?.title).toBe('（已撤回）OpenAtelier Beta 0.1.1-beta');
    fake.createRelease({ tag: 'index-1', title: 'OpenAtelier 总清单 1' });
    expect(fake.releases()[1]?.title).toBe('OpenAtelier 总清单 1');
    expect(() => fake.setReleaseTitle('app-v9.9.9-beta', 'x')).toThrow('没有 app-v9.9.9-beta');
  });
});
