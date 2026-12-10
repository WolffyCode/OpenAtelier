// 软件更新「查到 → 下载 → 核过 → 待装」整条路（需求 0225）：用现生成的测试证书签一个应用包、现生成的清单钥匙签总清单，
// 发到假 GitHub，起真实的 host 去查、下、核。只有证书签的包过得了核身份那一步，生成钥匙和签名都在发版脚本这边，所以放这里；
// 被拒的各种情况在 apps/host/src/app-update.test.ts。
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appRequirementOf, appUpdatePaths } from '@openatelier/host-core/app-update-install';
import { signIndex } from '@openatelier/host-core/release-signing';
import {
  appUpdateContract,
  type AppUpdateState,
  appUpdateStateSchema,
  type HostFrame,
  RELEASE_INDEX_FORMAT,
  RELEASE_REPOSITORY,
  type ReleaseIndex,
  wireName,
} from '@openatelier/protocol';
import {
  connectProtocolClient,
  type FakeGitHubReleases,
  frameOf,
  type HostProcess,
  type ProtocolClient,
  startFakeGitHubReleases,
  startHostProcess,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { rcodesignPath } from './rcodesign.ts';
import { signApp } from './sign-app.ts';
import { type GeneratedKeys, generateSigningKeys, SIGNING_SECRETS } from './signing-keys.ts';

// 现生成证书、签名、起 host、下载、核对，机器忙时要几十秒
const E2E_TIMEOUT_MS = 120_000;
const PLATFORM = `${process.platform}-${process.arch}`;
const APP_NAME = 'OpenAtelier Beta';
const BUNDLE_ID = 'com.wolffycode.openatelier.beta';
const CURRENT = '0.1.0-beta';
const NEXT = '0.1.1-beta';
const PUBLISHED_AT = '2026-12-10T00:00:00.000Z';
const STATE_SUBSCRIPTION = 'app-update-state';
// 不在测试里下载：rcodesign 在缓存里才跑（pnpm package:app 第一次会下载、核 sha256）
const hasRcodesign = existsSync(rcodesignPath());

const directories: string[] = [];

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-update-e2e-'));
  directories.push(directory);
  return directory;
}

/** 一个最小的应用包（主程序是系统的 true），用测试证书正式签，打成 zip，给出 zip 的字节。 */
function signedPackage(keys: GeneratedKeys, coreVersion: string): Buffer {
  const directory = newDirectory();
  const app = join(directory, `${APP_NAME}.app`);
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  mkdirSync(join(app, 'Contents', 'Frameworks'));
  copyFileSync('/usr/bin/true', join(app, 'Contents', 'MacOS', APP_NAME));
  const plist = join(app, 'Contents', 'Info.plist');
  execFileSync('plutil', ['-create', 'xml1', plist]);
  const entries = {
    CFBundleIdentifier: BUNDLE_ID,
    CFBundleExecutable: APP_NAME,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: coreVersion,
  };
  for (const [key, value] of Object.entries(entries)) {
    execFileSync('plutil', ['-insert', key, '-string', value, plist]);
  }
  const p12File = join(directory, 'signing.p12');
  const p12PasswordFile = join(directory, 'p12-password.txt');
  writeFileSync(p12File, Buffer.from(keys.secrets[SIGNING_SECRETS.p12], 'base64'));
  writeFileSync(p12PasswordFile, keys.secrets[SIGNING_SECRETS.p12Password]);
  signApp(app, {
    channel: 'beta',
    identity: { p12File, p12PasswordFile, certificateSha1: keys.config.certificateSha1 },
  });
  const zip = join(directory, 'app.zip');
  execFileSync('ditto', ['-c', '-k', '--keepParent', '--noextattr', '--norsrc', app, zip]);
  return readFileSync(zip);
}

/** 照流水线发一版软件和一份签好的总清单 `index-1`。 */
function publishRelease(fake: FakeGitHubReleases, keys: GeneratedKeys, zip: Buffer): void {
  const tag = `app-v${NEXT}`;
  const name = `OpenAtelier-Beta-${NEXT}-mac-arm64.zip`;
  fake.publishWithAssets({ tag, isPrerelease: true }, { [name]: zip });
  const index: ReleaseIndex = {
    format: RELEASE_INDEX_FORMAT,
    sequence: 1,
    generatedAt: PUBLISHED_AT,
    repository: RELEASE_REPOSITORY,
    app: {
      beta: {
        version: NEXT,
        commit: '1a2b3c4d',
        tag,
        publishedAt: PUBLISHED_AT,
        minimumOS: '13.0',
        pluginApi: { level: 1, minLevel: 1 },
        dataFormats: { canvas: 1 },
        files: {
          [PLATFORM]: {
            name,
            size: zip.length,
            sha256: createHash('sha256').update(zip).digest('hex'),
          },
        },
        changes: [{ version: NEXT, title: 'feat: 新功能', commit: '1a2b3c4d' }],
      },
      release: null,
    },
    plugins: {},
    withdrawn: { app: [], plugins: {} },
  };
  publishIndex(fake, keys, index);
}

/** 签好一份总清单，发成 `index-<sequence>`。 */
function publishIndex(fake: FakeGitHubReleases, keys: GeneratedKeys, index: ReleaseIndex): void {
  const bytes = Buffer.from(JSON.stringify(index));
  fake.publishWithAssets(
    { tag: `index-${String(index.sequence)}` },
    {
      'index.json': bytes,
      'index.json.sig': signIndex(bytes, keys.secrets[SIGNING_SECRETS.indexKey]),
    },
  );
}

function isStateFrame(
  frame: HostFrame,
): frame is Extract<HostFrame, { t: 'sub.open' | 'sub.event' }> {
  return (frame.t === 'sub.open' || frame.t === 'sub.event') && frame.id === STATE_SUBSCRIPTION;
}

describe.runIf(hasRcodesign)('查到、下载、核过、待装（要缓存里的 rcodesign，没有就跳过）', () => {
  let keys: GeneratedKeys;
  let fake: FakeGitHubReleases;
  let host: HostProcess;
  let client: ProtocolClient;
  let requestCount = 0;

  async function stateWhere(matches: (state: AppUpdateState) => boolean): Promise<AppUpdateState> {
    for (;;) {
      const state = appUpdateStateSchema.parse((await client.next(isStateFrame)).data);
      if (matches(state)) {
        return state;
      }
    }
  }

  async function invoke(
    method: keyof typeof appUpdateContract.methods,
    input: unknown,
  ): Promise<void> {
    requestCount += 1;
    const id = `req-${String(requestCount)}`;
    client.send({ t: 'req', id, method: wireName(appUpdateContract, method), input });
    const reply = await client.next(frameOf('res', id));
    expect(reply.result).toMatchObject({ ok: true });
  }

  beforeAll(async () => {
    keys = generateSigningKeys();
    fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
    publishRelease(fake, keys, signedPackage(keys, '0.1.1'));
    // 运行中的应用放在带中文和空格的目录里
    const appBundle = join(newDirectory(), '应用 程序', `${APP_NAME}.app`);
    mkdirSync(appBundle, { recursive: true });
    const context = {
      indexPublicKey: keys.config.indexPublicKey,
      certificateSha1: keys.config.certificateSha1,
      hasTestHooks: true,
      appBundle,
      appName: APP_NAME,
      bundleId: BUNDLE_ID,
    };
    host = await startHostProcess({
      env: {
        OPENATELIER_APP_VERSION: CURRENT,
        OPENATELIER_UPDATE_CONTEXT: JSON.stringify(context),
        OPENATELIER_UPDATE_BASE_URL: fake.baseUrl,
      },
    });
    client = await connectProtocolClient(host.url);
    const welcome = await client.hello(host.credential);
    if (welcome.t !== 'welcome') {
      throw new Error(`握手被拒：${welcome.reason}`);
    }
    client.send({
      t: 'sub',
      id: STATE_SUBSCRIPTION,
      topic: wireName(appUpdateContract, 'state'),
      args: {},
    });
  }, E2E_TIMEOUT_MS);

  afterAll(async () => {
    client.close();
    await host.stop();
    await fake.close();
    for (const directory of directories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test(
    '测试证书签的新版：查到、下完、核过，放进 staging 等着装；放着的包认的就是「包名 + 那张证书」',
    async () => {
      await invoke('check', { isManual: true });
      await stateWhere((state) => state.phase === 'available');
      await invoke('download', {});
      const ready = await stateWhere(
        (state) => state.phase === 'ready' || state.phase === 'failed',
      );
      expect(ready).toMatchObject({ phase: 'ready', release: { version: NEXT } });
      const staged = appUpdatePaths(host.home).stagedAppOf(NEXT, APP_NAME);
      const requirement = appRequirementOf(BUNDLE_ID, keys.config.certificateSha1);
      const verify = spawnSync('/usr/bin/codesign', ['--verify', '-R', `=${requirement}`, staged]);
      expect(verify.status).toBe(0);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    '下好了还没装就被撤回：删掉下好的，一次性提示带原因，回到「没事」',
    async () => {
      publishIndex(fake, keys, {
        format: RELEASE_INDEX_FORMAT,
        sequence: 2,
        generatedAt: PUBLISHED_AT,
        repository: RELEASE_REPOSITORY,
        app: { beta: null, release: null },
        plugins: {},
        withdrawn: {
          app: [{ version: NEXT, reason: '画布会丢卡片', at: PUBLISHED_AT }],
          plugins: {},
        },
      });
      await invoke('check', { isManual: false });
      const state = await stateWhere((candidate) => candidate.phase === 'idle');
      expect(state.notice).toBe(`已下好的 ${NEXT} 被撤回了：画布会丢卡片`);
      expect(state.release).toBeUndefined();
      expect(existsSync(appUpdatePaths(host.home).staging)).toBe(false);
    },
    E2E_TIMEOUT_MS,
  );
});
