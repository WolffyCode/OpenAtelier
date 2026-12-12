import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_REPOSITORY } from '@openatelier/protocol';
import { type FakeGitHubReleases, startFakeGitHubReleases } from '@openatelier/testkit/node';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { downloadTo, releaseAssetUrl } from './release-http.ts';

const TAG = 'app-v1.0.0-beta';
const NAME = 'OpenAtelier-1.0.0-beta-darwin-arm64.zip';
const CONTENT_BYTES = 64 * 1024;
const LISTED_BYTES = 1000;

describe('下载到文件（downloadTo）', () => {
  let fake: FakeGitHubReleases;
  let directory: string;
  let content: Buffer;

  beforeEach(async () => {
    fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
    directory = await mkdtemp(join(tmpdir(), '下载 到文件-'));
    content = randomBytes(CONTENT_BYTES);
    fake.publishWithAssets({ tag: TAG, isPrerelease: true }, { [NAME]: content });
  });
  afterEach(async () => {
    await fake.close();
    await rm(directory, { recursive: true, force: true });
  });

  function download(totalBytes: number, progress: number[] = []) {
    return downloadTo({
      url: releaseAssetUrl(fake.baseUrl, TAG, NAME),
      file: join(directory, `${NAME}.part`),
      totalBytes,
      request: { agent: undefined },
      onProgress: (received) => progress.push(received),
    });
  }

  test('大小对得上：照原样下完', async () => {
    const progress: number[] = [];
    await download(CONTENT_BYTES, progress);
    expect(await readFile(join(directory, `${NAME}.part`))).toEqual(content);
    expect(progress.at(-1)).toBe(CONTENT_BYTES);
  });

  test('服务器给的比清单写的多：马上停下、删掉文件、报错，进度不超过清单写的（需求 0244）', async () => {
    const progress: number[] = [];
    await expect(download(LISTED_BYTES, progress)).rejects.toThrow('比清单写的 1000 字节还大');
    expect(existsSync(join(directory, `${NAME}.part`))).toBe(false);
    expect(progress.every((received) => received <= LISTED_BYTES)).toBe(true);
  });
});
