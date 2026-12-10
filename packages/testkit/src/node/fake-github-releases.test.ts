import { request } from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { type FakeGitHubReleases, startFakeGitHubReleases } from './fake-github-releases.ts';

const REPOSITORY = 'WolffyCode/OpenAtelier';
const fakes: FakeGitHubReleases[] = [];

afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

async function started(): Promise<FakeGitHubReleases> {
  const fake = await startFakeGitHubReleases(REPOSITORY);
  fakes.push(fake);
  return fake;
}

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

describe('下载路径照 GitHub', () => {
  test('latest/download 跳到 latest 那条的 download，再跳到附件，拿到内容', async () => {
    const fake = await started();
    fake.createRelease({ tag: 'index-1' });
    fake.uploadAsset('index-1', 'index.json', '{"sequence":1}');
    fake.setLatest('index-1');
    const releases = `${fake.baseUrl}/${REPOSITORY}/releases`;
    const latest = await get(`${releases}/latest/download/index.json`);
    expect(latest.status).toBe(302);
    expect(latest.location).toBe(`/${REPOSITORY}/releases/download/index-1/index.json`);
    const download = await get(`${fake.baseUrl}${latest.location ?? ''}`);
    expect(download.status).toBe(302);
    const asset = await get(`${fake.baseUrl}${download.location ?? ''}`);
    expect(asset).toMatchObject({ status: 200, body: '{"sequence":1}' });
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
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true });
    fake.uploadAsset('app-v0.1.1-beta', 'a.zip', '0123456789');
    const asset = `${fake.baseUrl}/assets/app-v0.1.1-beta/a.zip`;
    expect(await get(asset, 'bytes=4-')).toMatchObject({ status: 206, body: '456789' });
    expect((await get(asset, 'bytes=10-')).status).toBe(416);
    fake.interruptNextDownload(3);
    expect(await get(asset)).toMatchObject({ status: 200, body: '012', isCut: true });
    expect(await get(asset)).toMatchObject({ status: 200, body: '0123456789', isCut: false });
  });
});

describe('模型的规矩照 GitHub', () => {
  test('预发布、草稿当不了 latest；删了 latest 那条就没有 latest，tag 还在', async () => {
    const fake = await started();
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true });
    expect(() => fake.setLatest('app-v0.1.1-beta')).toThrow('当不了 latest');
    fake.createRelease({ tag: 'index-2', isDraft: true });
    expect(() => fake.setLatest('index-2')).toThrow('当不了 latest');
    fake.publishRelease('index-2');
    fake.setLatest('index-2');
    expect(fake.latestTag()).toBe('index-2');
    fake.deleteRelease('index-2');
    expect(fake.latestTag()).toBeUndefined();
    expect(fake.tags()).toEqual(['app-v0.1.1-beta', 'index-2']);
    expect(fake.releases().map((release) => release.tag)).toEqual(['app-v0.1.1-beta']);
  });

  test('列出来的 release 带着目标提交和每个附件的大小', async () => {
    const fake = await started();
    fake.createRelease({ tag: 'app-v0.1.1-beta', isPrerelease: true, targetCommit: '1a2b3c4d' });
    fake.uploadAsset('app-v0.1.1-beta', 'a.zip', '0123456789');
    fake.uploadAsset('app-v0.1.1-beta', 'app-entry.json', '{}');
    fake.createRelease({ tag: 'index-1' });
    expect(fake.releases()).toEqual([
      {
        tag: 'app-v0.1.1-beta',
        isPrerelease: true,
        isDraft: false,
        targetCommit: '1a2b3c4d',
        assets: [
          { name: 'a.zip', size: 10 },
          { name: 'app-entry.json', size: 2 },
        ],
      },
      { tag: 'index-1', isPrerelease: false, isDraft: false, targetCommit: '', assets: [] },
    ]);
  });

  test('同一个 tag 不能建两条；有 release 的 tag 删不掉', async () => {
    const fake = await started();
    fake.createRelease({ tag: 'index-1' });
    expect(() => fake.createRelease({ tag: 'index-1' })).toThrow('已经有');
    expect(() => fake.deleteTag('index-1')).toThrow('先删 release');
    fake.deleteRelease('index-1');
    fake.deleteTag('index-1');
    expect(fake.tags()).toEqual([]);
  });
});
