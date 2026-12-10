// 软件更新的检查器（需求 0225）：起真实的 host 进程，主进程交的上下文和测试地址经环境变量给它，假 GitHub 上发签好的
// 总清单，经协议调 appUpdate、读 state 话题。核签名、核软件包、下载续传的细节由 host-core 的单测验。
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appUpdatePaths } from '@openatelier/host-core/app-update-install';
import { rawPublicKeyOf, signIndex } from '@openatelier/host-core/release-signing';
import {
  type AppEntry,
  appUpdateContract,
  type AppUpdateState,
  appUpdateStateSchema,
  RELEASE_INDEX_FORMAT,
  RELEASE_REPOSITORY,
  type ReleaseIndex,
} from '@openatelier/protocol';
import { type HostFrame, wireName } from '@openatelier/sdk';
import {
  type FakeGitHubReleases,
  type HostProcess,
  type ProtocolClient,
  startFakeGitHubReleases,
  startHostProcess,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { confirmAppInstall, recordAppInstallResult } from './launcher.ts';
import { call, nextId, openClient } from './testing/protocol-session.ts';

// 起真实进程、起 codesign 和 ditto，机器忙时慢
const HOST_START_TIMEOUT_MS = 30_000;
const PLATFORM = `${process.platform}-${process.arch}`;
const APP_NAME = 'OpenAtelier Beta';
const BUNDLE_ID = 'com.wolffycode.openatelier.beta';
const CURRENT = '0.1.0-beta';
const NEXT = '0.1.1-beta';
const NEWER = '0.1.2-beta';
const CERTIFICATE_SHA1 = '00112233445566778899AABBCCDDEEFF00112233';
const PUBLISHED_AT = '2026-12-10T00:00:00.000Z';
const INDEX_FILE = 'index.json';
const SIGNATURE_FILE = 'index.json.sig';
/** 下载发到这里就断开，测接着下。 */
const CUT_BYTES = 1000;
const READ_ONLY_DIRECTORY_MODE = 0o555;
const PRIVATE_DIRECTORY_MODE = 0o700;
const NETWORK_PROBLEM = '网络不通，稍后再试';

type StateFrame = Extract<HostFrame, { t: 'sub.open' } | { t: 'sub.event' }>;

const directories: string[] = [];

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-app-update-test-'));
  directories.push(directory);
  return directory;
}

/**
 * 一个 ad-hoc 签名的应用包打成的 zip：包名、版本都对，但不是那张证书签的，核身份那一步一定过不了。
 * 正式证书签的包能装，由 host-core 核软件包的单测和打包检查验。
 */
function adHocPackage(coreVersion: string): Buffer {
  const directory = newDirectory();
  const app = join(directory, `${APP_NAME}.app`);
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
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
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', app], { stdio: 'pipe' });
  const zip = join(directory, 'app.zip');
  execFileSync('ditto', ['-c', '-k', '--keepParent', '--noextattr', '--norsrc', app, zip]);
  return readFileSync(zip);
}

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 发一版软件：预发布 release `app-v<版本>`，附件是安装包；给出总清单里它的条目。 */
function publishApp(fake: FakeGitHubReleases, version: string, zip: Buffer): AppEntry {
  const tag = `app-v${version}`;
  const name = `OpenAtelier-Beta-${version}-mac-arm64.zip`;
  fake.publishWithAssets({ tag, isPrerelease: true }, { [name]: zip });
  return {
    version,
    commit: '1a2b3c4d',
    tag,
    publishedAt: PUBLISHED_AT,
    minimumOS: '13.0',
    pluginApi: { level: 1, minLevel: 1 },
    dataFormats: { canvas: 1 },
    files: { [PLATFORM]: { name, size: zip.length, sha256: sha256Of(zip) } },
    changes: [{ version, title: `feat: ${version} 的新功能`, commit: '1a2b3c4d' }],
  };
}

/** 发一份总清单 `index-<sequence>`（照流水线：先建草稿、传齐再发布，新发布的正式 release 就是 latest）。 */
function publishIndex(
  fake: FakeGitHubReleases,
  input: {
    readonly sequence: number;
    readonly beta: AppEntry | null;
    readonly withdrawn?: ReleaseIndex['withdrawn']['app'];
  },
  privateKeyPem: string,
): void {
  const index: ReleaseIndex = {
    format: RELEASE_INDEX_FORMAT,
    sequence: input.sequence,
    generatedAt: PUBLISHED_AT,
    repository: RELEASE_REPOSITORY,
    app: { beta: input.beta, release: null },
    plugins: {},
    withdrawn: { app: input.withdrawn ?? [], plugins: {} },
  };
  const bytes = Buffer.from(JSON.stringify(index));
  const tag = `index-${String(input.sequence)}`;
  fake.publishWithAssets(
    { tag },
    { [INDEX_FILE]: bytes, [SIGNATURE_FILE]: signIndex(bytes, privateKeyPem) },
  );
}

function newIndexKey(): { privateKeyPem: string; publicKey: string } {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: rawPublicKeyOf(privateKey),
  };
}

describe('软件更新的检查器（真实 host 进程，假 GitHub）', () => {
  const indexKey = newIndexKey();
  let fake: FakeGitHubReleases;
  let host: HostProcess;
  let client: ProtocolClient;
  let subscription: string;
  /** 运行中的应用所在的目录（带中文和空格），测「位置不对」时临时改成只读。 */
  let applications: string;

  function isStateFrame(frame: HostFrame): frame is StateFrame {
    return (frame.t === 'sub.open' || frame.t === 'sub.event') && frame.id === subscription;
  }

  /** 订阅推来的状态，等到满足 `matches` 的那一份（开场那份也算）。 */
  async function stateWhere(matches: (state: AppUpdateState) => boolean): Promise<AppUpdateState> {
    for (;;) {
      const frame = await client.next(isStateFrame);
      const state = appUpdateStateSchema.parse(frame.data);
      if (matches(state)) {
        return state;
      }
    }
  }

  async function invoke(method: keyof typeof appUpdateContract.methods, input: unknown) {
    const { result } = await call(client, wireName(appUpdateContract, method), input);
    return result;
  }

  beforeAll(async () => {
    fake = await startFakeGitHubReleases(RELEASE_REPOSITORY);
    // 运行中的应用：只要它所在的目录写得进、跟数据目录在同一个卷上，检查器就肯查
    applications = join(newDirectory(), '应用 程序');
    const appBundle = join(applications, `${APP_NAME}.app`);
    mkdirSync(appBundle, { recursive: true });
    const context = {
      indexPublicKey: indexKey.publicKey,
      certificateSha1: CERTIFICATE_SHA1,
      baseUrl: fake.baseUrl,
      appBundle,
      appName: APP_NAME,
      bundleId: BUNDLE_ID,
    };
    host = await startHostProcess({
      env: {
        OPENATELIER_APP_VERSION: CURRENT,
        OPENATELIER_UPDATE_CONTEXT: JSON.stringify(context),
      },
    });
    ({ client } = await openClient(host));
    subscription = nextId('app-update');
    client.send({
      t: 'sub',
      id: subscription,
      topic: wireName(appUpdateContract, 'state'),
      args: {},
    });
  }, HOST_START_TIMEOUT_MS);

  afterAll(async () => {
    client.close();
    await host.stop();
    await fake.close();
    for (const directory of directories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('位置不对：带着是哪一种；位置好了接着查', async () => {
    chmodSync(applications, READ_ONLY_DIRECTORY_MODE);
    try {
      expect(await invoke('check', { isManual: true })).toMatchObject({ ok: true });
      const blocked = await stateWhere((candidate) => candidate.phase === 'blocked');
      expect(blocked).toMatchObject({
        blockedBy: 'notWritable',
        problem: '这个账号不能往「应用程序」里装，请用管理员账号更新，或者去 GitHub 手动下载',
      });
    } finally {
      chmodSync(applications, PRIVATE_DIRECTORY_MODE);
    }
    await invoke('check', { isManual: true });
    // 还没发过总清单：检查失败，不带版本；原因不带「检查失败：」前缀，界面自己加
    const state = await stateWhere((candidate) => candidate.phase === 'failed');
    expect(state.problem).toBe('还没有发布过的清单');
    expect(state.blockedBy).toBeUndefined();
    expect(state.release).toBeUndefined();
  });

  test('有新版本：给出版本、大小和这之间的变更', async () => {
    const zip = adHocPackage('0.1.1');
    publishIndex(fake, { sequence: 1, beta: publishApp(fake, NEXT, zip) }, indexKey.privateKeyPem);
    await invoke('check', { isManual: true });
    const state = await stateWhere((candidate) => candidate.phase === 'available');
    expect(state.release).toMatchObject({
      version: NEXT,
      size: zip.length,
      changes: [{ version: NEXT, title: `feat: ${NEXT} 的新功能` }],
    });
  });

  test(
    '下到一半取消：回到「有新版本」，下了的留着；再下、断了、重试都带 Range 接着下；下好的包不是那张证书签的：拒绝，不放进待装',
    async () => {
      fake.stallNextDownload(CUT_BYTES);
      const stalled = invoke('download', {});
      await stateWhere(
        (candidate) => candidate.phase === 'downloading' && (candidate.progress?.received ?? 0) > 0,
      );
      // 正在下的时候不让跳过：要先取消
      expect(await invoke('skip', { version: NEXT })).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT' },
      });
      expect(await invoke('cancelDownload', {})).toMatchObject({ ok: true });
      const cancelled = await stateWhere((candidate) => candidate.phase === 'available');
      expect(cancelled.release?.version).toBe(NEXT);
      expect(await stalled).toMatchObject({ ok: true });

      fake.interruptNextDownload(CUT_BYTES);
      await invoke('download', {});
      const cut = await stateWhere((candidate) => candidate.phase === 'failed');
      expect(cut).toMatchObject({ release: { version: NEXT }, problem: NETWORK_PROBLEM });
      await invoke('retry', {});
      const state = await stateWhere(
        (candidate) => candidate.phase === 'failed' && candidate.problem !== NETWORK_PROBLEM,
      );
      expect(state).toMatchObject({
        release: { version: NEXT },
        problem: '安装包签名校验失败：不是同一个身份签的',
      });
      const ranges = fake.downloads
        .filter((download) => download.tag === `app-v${NEXT}`)
        .map((download) => download.range);
      // 每次都从已经写进文件的地方接着下：取消、断开时收到的都写完了才关文件
      expect(ranges).toEqual([
        undefined,
        `bytes=${String(CUT_BYTES)}-`,
        `bytes=${String(CUT_BYTES * 2)}-`,
      ]);
    },
    HOST_START_TIMEOUT_MS,
  );

  test('手动回到上一个版本：换下来的那一版记跳过，不再提示它；上次换包的结果给出来，dismiss 以后清掉', async () => {
    const swapBack = {
      format: 1,
      mode: 'swap-back',
      outcome: 'installed',
      from: NEXT,
      to: CURRENT,
      at: PUBLISHED_AT,
    } as const;
    await recordAppInstallResult(host.home, swapBack);
    await invoke('check', { isManual: true });
    const state = await stateWhere((candidate) => candidate.phase === 'upToDate');
    expect(state.lastResult).toEqual(swapBack);
    await invoke('dismiss', {});
    const dismissed = await stateWhere((candidate) => candidate.phase === 'idle');
    expect(dismissed.lastResult).toBeUndefined();
  });

  test('清单不是认的那把钥匙签的：整份不用，原因写明', async () => {
    const otherKey = newIndexKey();
    publishIndex(fake, { sequence: 2, beta: null }, otherKey.privateKeyPem);
    await invoke('dismiss', {});
    await invoke('check', { isManual: true });
    const state = await stateWhere(
      (candidate) => candidate.phase === 'failed' && candidate.release === undefined,
    );
    expect(state.problem).toContain('签名核不过');
  });

  test('撤回了的不再提示，正在用的被撤回带原因；出了更新的又提示，装旧的之前再问回「有更新的」；跳过以后不再提示', async () => {
    publishIndex(
      fake,
      {
        sequence: 3,
        beta: null,
        withdrawn: [
          { version: NEXT, reason: '画布会丢卡片', at: PUBLISHED_AT },
          { version: CURRENT, reason: '登录会卡住', at: PUBLISHED_AT },
        ],
      },
      indexKey.privateKeyPem,
    );
    await invoke('dismiss', {});
    await invoke('check', { isManual: true });
    // 正在用的这一版也被撤回了：带着原因，浮岛据此提示「回到上一个版本」（0227）
    const withdrawn = await stateWhere((candidate) => candidate.phase === 'upToDate');
    expect(withdrawn.withdrawnCurrent).toEqual({ reason: '登录会卡住' });

    const newer = publishApp(fake, NEWER, adHocPackage('0.1.2'));
    publishIndex(fake, { sequence: 4, beta: newer }, indexKey.privateKeyPem);
    await invoke('check', { isManual: true });
    const available = await stateWhere((candidate) => candidate.phase === 'available');
    expect(available.release?.version).toBe(NEWER);
    // 新清单里正在用的这一版不再算撤回：提示跟着消失
    expect(available.withdrawnCurrent).toBeUndefined();
    // 主进程正要装下好的旧一版时又出了更新的：不装它，回「有更新的」
    expect(await confirmAppInstall(host.home, NEXT)).toEqual({
      verdict: 'newer',
      reason: `有更新的 ${NEWER}`,
    });

    await invoke('skip', { version: NEWER });
    await stateWhere((candidate) => candidate.phase === 'idle');
    await invoke('check', { isManual: true });
    await stateWhere((candidate) => candidate.phase === 'upToDate');
  });

  test('主进程装之前经 host.sock 再问一次：能装；装之前刚被撤回了就不装，原因带回去', async () => {
    expect(await confirmAppInstall(host.home, NEWER)).toEqual({ verdict: 'install' });
    publishIndex(
      fake,
      {
        sequence: 5,
        beta: null,
        withdrawn: [{ version: NEWER, reason: '启动就闪退', at: PUBLISHED_AT }],
      },
      indexKey.privateKeyPem,
    );
    expect(await confirmAppInstall(host.home, NEWER)).toEqual({
      verdict: 'withdrawn',
      reason: '启动就闪退',
    });
  });

  test('latest 退回到旧的那份清单（比见过的序号小）：整份不用，原因写明；装之前再问也只回「拿不到」', async () => {
    // 删掉最新的 index-5，GitHub 的 latest 回落到 index-4：签名照样核得过，只能靠序号认出它是旧的
    fake.deleteRelease('index-5');
    await invoke('dismiss', {});
    await invoke('check', { isManual: true });
    const state = await stateWhere((candidate) => candidate.phase === 'failed');
    expect(state.problem).toContain('比上次的旧');
    expect(await confirmAppInstall(host.home, NEWER)).toMatchObject({ verdict: 'unreachable' });
  });

  test('签名核得过、版本号格式不对的清单：整份不用，原因写明；host 不崩', async () => {
    // 流水线要是把版本号写成没有通道的 0.1.3，读的一方比版本时会出错：核清单时就挡掉
    const malformed = publishApp(fake, '0.1.3', Buffer.from('不会被下载'));
    publishIndex(fake, { sequence: 6, beta: malformed }, indexKey.privateKeyPem);
    await invoke('dismiss', {});
    await invoke('check', { isManual: true });
    const state = await stateWhere((candidate) => candidate.phase === 'failed');
    expect(state.problem).toBe('清单里 beta 那一版的版本号不对');
    expect(host.child.exitCode).toBeNull();
  });

  test('查的路上出了没料到的错（状态文件写不进）：手动查转成不带版本的检查失败，host 不崩；好了以后照常查', async () => {
    await invoke('dismiss', {});
    const { stateFile } = appUpdatePaths(host.home);
    rmSync(stateFile, { force: true });
    // 状态文件的位置被一个目录占了，写的时候就会抛错
    mkdirSync(stateFile);
    try {
      expect(await invoke('check', { isManual: true })).toMatchObject({ ok: true });
      const state = await stateWhere(
        (candidate) =>
          candidate.phase === 'failed' && candidate.problem === '检查时出了错，稍后再试',
      );
      expect(state.release).toBeUndefined();
      expect(host.child.exitCode).toBeNull();
    } finally {
      rmSync(stateFile, { recursive: true, force: true });
    }
    expect(await invoke('check', { isManual: true })).toMatchObject({ ok: true });
    await stateWhere(
      (candidate) => candidate.phase === 'failed' && candidate.problem !== '检查时出了错，稍后再试',
    );
  });
});
