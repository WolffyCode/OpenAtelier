import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_REPOSITORY, type PluginEntry } from '@openatelier/protocol';
import { type FakeGitHubReleases, startFakeGitHubReleases } from '@openatelier/testkit/node';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { PluginStore } from '../store/plugin-store.ts';
import { pluginEntryOf } from './market-testing.ts';
import { PluginDownloads } from './plugin-downloads.ts';
import { forbiddenTrash } from '../store/testing/forbidden-trash.ts';

const CARD = 'openatelier.test-echo-card';
const PACKAGE_BYTES = 64 * 1024;
const BROKEN_AT = 1000;
const READ_ONLY_DIRECTORY = 0o555;

function noProgress(): void {
  // 这几条用例不看进度
}

describe('下载插件包（PluginDownloads，需求 0244）', () => {
  let fake: FakeGitHubReleases;
  let home: string;
  let content: Buffer;
  let entry: PluginEntry;
  let fileName: string;
  let downloads: PluginDownloads;

  beforeEach(async () => {
    fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
    home = await mkdtemp(join(tmpdir(), '插件 下载-'));
    content = randomBytes(PACKAGE_BYTES);
    const base = pluginEntryOf(CARD, '0.1.0-beta');
    const name = `${CARD}-0.1.0-beta.oaplugin`;
    fileName = name;
    const sha256 = createHash('sha256').update(content).digest('hex');
    entry = { ...base, files: { any: { name, size: content.length, sha256, fingerprint: 'f' } } };
    fake.publishWithAssets({ tag: entry.tag, isPrerelease: true }, { [name]: content });
    const store = new PluginStore({
      home,
      logger: { warn: () => undefined },
      moveToTrash: forbiddenTrash,
    });
    downloads = new PluginDownloads({ store, baseUrl: fake.baseUrl, agent: undefined });
  });
  afterEach(async () => {
    await fake.close();
    await rm(home, { recursive: true, force: true });
  });

  test('下完放在 staging/downloads/<文件名>，带条目里的大小和 sha256；已经下好的不再下', async () => {
    const progress: number[] = [];
    const downloaded = await downloads.download(entry, {
      signal: new AbortController().signal,
      onProgress: (received, total) => progress.push(received / total),
    });
    expect(downloaded).toEqual({
      file: join(home, 'plugins/staging/downloads', fileName),
      size: PACKAGE_BYTES,
      sha256: createHash('sha256').update(content).digest('hex'),
    });
    expect(await readFile(downloaded.file)).toEqual(content);
    expect(progress.at(-1)).toBe(1);
    await downloads.download(entry, {
      signal: new AbortController().signal,
      onProgress: noProgress,
    });
    expect(fake.downloads).toHaveLength(1);
  });

  test('断网：.part 留着，再下用 Range 接着下（验收 14）', async () => {
    fake.interruptNextDownload(BROKEN_AT);
    const signal = new AbortController().signal;
    await expect(
      downloads.download(entry, { signal, onProgress: noProgress }),
    ).rejects.toBeInstanceOf(Error);
    const part = join(home, 'plugins/staging/downloads', `${fileName}.part`);
    expect((await readFile(part)).length).toBe(BROKEN_AT);
    const downloaded = await downloads.download(entry, { signal, onProgress: noProgress });
    expect(await readFile(downloaded.file)).toEqual(content);
    expect(fake.downloads.map((download) => download.range)).toEqual([
      undefined,
      `bytes=${String(BROKEN_AT)}-`,
    ]);
  });

  test('取消：下了的删掉，回 CANCELED（验收 14）', async () => {
    fake.stallNextDownload(BROKEN_AT);
    const controller = new AbortController();
    const downloading = downloads.download(entry, {
      signal: controller.signal,
      onProgress: (received) => {
        if (received >= BROKEN_AT) {
          controller.abort();
        }
      },
    });
    await expect(downloading).rejects.toMatchObject({ code: 'CANCELED' });
    expect(await readdir(join(home, 'plugins/staging/downloads'))).toEqual([]);
  });

  test('没有给这台机器的包：NOT_FOUND，不发请求', async () => {
    const linuxOnly = {
      ...entry,
      files: { 'linux-x64': { name: fileName, size: 1, sha256: 'a'.repeat(64), fingerprint: 'f' } },
    };
    const signal = new AbortController().signal;
    await expect(
      downloads.download(linuxOnly, { signal, onProgress: noProgress }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(fake.downloads).toHaveLength(0);
  });

  test('校验没过时丢掉：下好的、下到一半的都删', async () => {
    const downloaded = await downloads.download(entry, {
      signal: new AbortController().signal,
      onProgress: noProgress,
    });
    await writeFile(`${downloaded.file}.part`, 'x');
    await downloads.discard(entry);
    expect(await readdir(join(home, 'plugins/staging/downloads'))).toEqual([]);
  });

  test('启动时清 staging/：除了 downloads/ 都删，只读的解包目录也删（需求 0244 一审）', async () => {
    await downloads.download(entry, {
      signal: new AbortController().signal,
      onProgress: noProgress,
    });
    const staging = join(home, 'plugins/staging');
    const unpacked = join(staging, 'unpack-崩在半路');
    await mkdir(join(unpacked, 'assets'), { recursive: true });
    await writeFile(join(unpacked, 'assets/图 标.svg'), '<svg/>');
    await chmod(join(unpacked, 'assets'), READ_ONLY_DIRECTORY);
    await writeFile(join(staging, '别的'), 'x');
    expect(await downloads.sweep([entry])).toBe(2);
    expect(await readdir(staging)).toEqual(['downloads']);
    expect(await readdir(join(staging, 'downloads'))).toEqual([fileName]);
  });

  test('启动时清：不是总清单里哪个插件最新那一版的包和 .part 都删；目录还没有也不出错', async () => {
    expect(await downloads.sweep([entry])).toBe(0);
    const directory = join(home, 'plugins/staging/downloads');
    await downloads.download(entry, {
      signal: new AbortController().signal,
      onProgress: noProgress,
    });
    await writeFile(join(directory, 'openatelier.test-echo-card-0.0.9-beta.oaplugin.part'), 'old');
    await writeFile(join(directory, 'openatelier.gone-0.1.0-beta.oaplugin'), 'gone');
    expect(await downloads.sweep([entry])).toBe(2);
    expect(await readdir(directory)).toEqual([fileName]);
  });
});
