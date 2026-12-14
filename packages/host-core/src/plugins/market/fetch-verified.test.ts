import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_REPOSITORY, type PluginEntry } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import {
  type FakeGitHubReleases,
  newTestSigningKey,
  startFakeGitHubReleases,
} from '@openatelier/testkit/node';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { PluginStore } from '../store/plugin-store.ts';
import { pluginEntryOf, writeTestPluginPackage } from './market-testing.ts';
import { fetchVerifiedPlugin } from './fetch-verified.ts';
import { PluginDownloads } from './plugin-downloads.ts';
import { forbiddenTrash } from '../store/testing/forbidden-trash.ts';

const VERSION = '0.1.0-beta';
const FINGERPRINT = 'fp-demo';
const OUR_KEY = newTestSigningKey();
const OTHER_KEY = newTestSigningKey();

function sha256(bytes: string | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

interface PackageOptions {
  readonly id: string;
  readonly signedBy?: { readonly privateKeyPem: string };
  readonly hasExtraFile?: boolean;
}

describe('在线装的下载和五关校验（需求 0244，验收 20 的包那几项）', () => {
  let root: string;
  let fake: FakeGitHubReleases;
  let store: PluginStore;
  let downloads: PluginDownloads;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), '下载 核包-'));
    fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
    store = new PluginStore({
      home: root,
      logger: { warn: () => undefined },
      moveToTrash: forbiddenTrash,
    });
    downloads = new PluginDownloads({ store, baseUrl: fake.baseUrl, agent: undefined });
  });
  afterEach(async () => {
    await fake.close();
    await rm(root, { recursive: true, force: true });
  });

  /** 打一个包、发到假 GitHub，回总清单里它的条目（sha256 照实，或者故意写错）。 */
  async function publishPackage(
    options: PackageOptions,
    listedSha256?: string,
  ): Promise<PluginEntry> {
    const zip = join(root, 'p.oaplugin');
    await writeTestPluginPackage(zip, {
      manifest: { id: options.id, fingerprint: FINGERPRINT, version: VERSION },
      ...(options.signedBy === undefined ? {} : { signedBy: options.signedBy }),
      ...(options.hasExtraFile === undefined ? {} : { hasExtraFile: options.hasExtraFile }),
    });
    const bytes = await readFile(zip);
    const entry = pluginEntryOf(options.id, VERSION);
    const name = `${options.id}-${VERSION}.oaplugin`;
    fake.publishWithAssets({ tag: entry.tag, isPrerelease: true }, { [name]: bytes });
    const file = {
      name,
      size: (await stat(zip)).size,
      sha256: listedSha256 ?? sha256(bytes),
      fingerprint: FINGERPRINT,
    };
    return { ...entry, files: { any: file } };
  }

  function fetchOf(id: string, entry: PluginEntry) {
    return fetchVerifiedPlugin({
      downloads,
      store,
      id,
      entry,
      expectation: { publicKey: OUR_KEY.publicKey, pluginApi: PLUGIN_API_LEVELS },
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
  }

  async function leftovers(): Promise<string[]> {
    const staging = await readdir(store.paths.staging);
    const downloaded = await readdir(join(store.paths.staging, 'downloads'));
    return [...staging.filter((name) => name !== 'downloads'), ...downloaded];
  }

  test('五关都过：解开的目录交出去，带产物清单和按签名算出的种类', async () => {
    const id = 'openatelier.test-echo-card';
    const entry = await publishPackage({ id, signedBy: OUR_KEY });
    const fetched = await fetchOf(id, entry);
    if (!fetched.ok) {
      throw new Error(JSON.stringify(fetched.problem));
    }
    expect(fetched.kind).toBe('official');
    expect(fetched.manifest.version).toBe(VERSION);
    expect(await readdir(fetched.directory)).toEqual(
      expect.arrayContaining(['plugin.json', 'plugin.sig', 'page.js']),
    );
  });

  test.each([
    {
      name: '包被改过（跟条目的 sha256 对不上）',
      options: { id: 'openatelier.test-echo-card', signedBy: OUR_KEY },
      listedSha256: 'f'.repeat(64),
      code: 'package-mismatch',
    },
    {
      name: '签名不是我们的',
      options: { id: 'openatelier.test-echo-card', signedBy: OTHER_KEY },
      code: 'bad-signature',
    },
    {
      name: 'openatelier. 开头却没签名（冒用官方 id）',
      options: { id: 'openatelier.test-echo-card' },
      code: 'impostor',
    },
    {
      name: '多一个文件',
      options: { id: 'tester.extra', hasExtraFile: true },
      code: 'bad-package',
    },
  ])('$name：拒，写清原因；下的包和解开的目录都删掉', async ({ options, listedSha256, code }) => {
    const entry = await publishPackage(options, listedSha256);
    const fetched = await fetchOf(options.id, entry);
    expect(fetched).toMatchObject({ ok: false, problem: { code } });
    expect(await leftovers()).toEqual([]);
  });
});
