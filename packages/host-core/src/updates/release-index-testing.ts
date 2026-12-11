import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_REPOSITORY, type ReleaseIndex } from '@openatelier/protocol';
import { type FakeGitHubReleases, startFakeGitHubReleases } from '@openatelier/testkit/node';
import { manualTimers } from '../fs/fs-testing.ts';
import { ReleaseIndexFeed } from './release-index-feed.ts';
import { rawPublicKeyOf, signIndex } from './release-signing.ts';

export const INDEX_TIME = '2026-12-11T00:00:00.000Z';

function publishIndex(
  fake: FakeGitHubReleases,
  changes: Partial<ReleaseIndex>,
  signingKey: string,
): ReleaseIndex {
  const index: ReleaseIndex = {
    format: 1,
    sequence: 1,
    generatedAt: INDEX_TIME,
    repository: RELEASE_REPOSITORY,
    app: { beta: null, release: null },
    plugins: {},
    withdrawn: { app: [], plugins: {} },
    ...changes,
  };
  const bytes = Buffer.from(JSON.stringify(index));
  fake.publishWithAssets(
    { tag: `index-${String(index.sequence)}` },
    {
      'index.json': bytes,
      'index.json.sig': signIndex(bytes, signingKey),
    },
  );
  return index;
}

/** 网络、签名、落盘走真实实现；只把时钟换成手动推进的。 */
export async function indexFixture() {
  const home = await mkdtemp(join(tmpdir(), '总清单 检查-'));
  const fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
  const { privateKey } = generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const timers = manualTimers();
  const logs: string[] = [];
  const feeds: ReleaseIndexFeed[] = [];
  const options = {
    source: {
      home,
      baseUrl: fake.baseUrl,
      repository: RELEASE_REPOSITORY,
      publicKey: rawPublicKeyOf(privateKey),
    },
    timers,
    proxy: undefined,
    log: (message: string) => {
      logs.push(message);
    },
  };
  const createFeed = () => {
    const feed = new ReleaseIndexFeed(options);
    feeds.push(feed);
    return feed;
  };
  const publish = (changes: Partial<ReleaseIndex> = {}, signingKey = privateKeyPem) =>
    publishIndex(fake, changes, signingKey);

  return {
    home,
    fake,
    timers,
    logs,
    options,
    createFeed,
    publish,
    async close() {
      for (const feed of feeds) {
        feed.stop();
      }
      await fake.close();
      await rm(home, { recursive: true, force: true });
    },
  };
}
