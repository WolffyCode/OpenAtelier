import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import {
  appRequirementOf,
  appUpdatePaths,
  designatedRequirementOf,
  installBlockOf,
  previousVersionOf,
  verifyAppPackage,
} from './app-update-install.ts';

const APP_NAME = 'Install Test';
const BUNDLE_ID = 'com.example.openatelier-install-test';
const READ_ONLY_DIRECTORY_MODE = 0o555;
const PRIVATE_DIRECTORY_MODE = 0o700;
// 起 codesign、plutil 这些进程，机器忙时慢
const SIGNING_TIMEOUT_MS = 30_000;

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) {
    chmodSync(directory, PRIVATE_DIRECTORY_MODE);
    rmSync(directory, { recursive: true, force: true });
  }
});

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-install-test-'));
  directories.push(directory);
  return directory;
}

/** 一个最小的应用包：主程序是系统的 true，ad-hoc 签名。`marker` 不同，签出来的身份（cdhash）就不同。 */
function fakeApp(
  input: { readonly bundleId?: string; readonly version?: string; readonly marker?: string } = {},
): string {
  const app = join(newDirectory(), `${APP_NAME}.app`);
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  copyFileSync('/usr/bin/true', join(app, 'Contents', 'MacOS', APP_NAME));
  const plist = join(app, 'Contents', 'Info.plist');
  execFileSync('plutil', ['-create', 'xml1', plist]);
  const entries = {
    CFBundleIdentifier: input.bundleId ?? BUNDLE_ID,
    CFBundleExecutable: APP_NAME,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: input.version ?? '0.1.1',
    OATestMarker: input.marker ?? 'one',
  };
  for (const [key, value] of Object.entries(entries)) {
    execFileSync('plutil', ['-insert', key, '-string', value, plist]);
  }
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', app], { stdio: 'pipe' });
  return app;
}

/** 包名、版本对上了才核身份；这几条用例走不到核身份那一步，身份随便给一个。 */
const EXPECTED = {
  appName: APP_NAME,
  bundleId: BUNDLE_ID,
  version: '0.1.1-beta',
  requirement: appRequirementOf(BUNDLE_ID, '00'),
};

test('应用认的身份：包名，加上 signing.json 里那张证书（指纹按 codesign 的写法小写）', () => {
  expect(appRequirementOf('com.wolffycode.openatelier.beta', 'AABB')).toBe(
    'identifier "com.wolffycode.openatelier.beta" and certificate leaf = H"aabb"',
  );
});

describe('文件放哪', () => {
  test('都在 <数据目录>/app-updates 下；上一个版本的目录名不带 .app', () => {
    const paths = appUpdatePaths('data');
    expect(paths.root).toBe('data/app-updates');
    expect(paths.stagedAppOf('0.1.1-beta', 'OpenAtelier Beta')).toBe(
      'data/app-updates/staging/0.1.1-beta/OpenAtelier Beta.app',
    );
    expect(paths.previousAppOf('0.1.0-beta')).toBe('data/app-updates/previous/app-0.1.0-beta');
    expect(paths.healthyMarkerOf('0.1.1-beta')).toBe('data/app-updates/healthy-0.1.1-beta');
    expect([paths.stateFile, paths.trialFile, paths.swapResultFile]).toEqual([
      'data/app-updates/state.json',
      'data/app-updates/trial.json',
      'data/app-updates/swap-result.json',
    ]);
  });

  test('previous 里只认 app-<版本>', () => {
    expect(previousVersionOf('app-0.1.0-beta')).toBe('0.1.0-beta');
    expect(previousVersionOf('.DS_Store')).toBeUndefined();
  });
});

describe('核软件包', () => {
  test(
    '包名、版本、主程序、签名、身份都对就过；身份不满足给的那条就不过',
    async () => {
      const app = fakeApp();
      const requirement = await designatedRequirementOf(app);
      expect(requirement).toMatch(/^cdhash H"/);
      expect(await verifyAppPackage(app, { ...EXPECTED, requirement: requirement ?? '' })).toEqual({
        ok: true,
      });
      expect(await verifyAppPackage(app, EXPECTED)).toEqual({
        ok: false,
        problem: '安装包签名校验失败：不是同一个身份签的',
      });
    },
    SIGNING_TIMEOUT_MS,
  );

  test(
    '包名不对、版本不对、签名被改过、身份不对：各报各的原因',
    async () => {
      expect(await verifyAppPackage(fakeApp({ bundleId: 'com.example.other' }), EXPECTED)).toEqual({
        ok: false,
        problem: `安装包不是 ${APP_NAME}`,
      });
      expect(await verifyAppPackage(fakeApp({ version: '0.2.0' }), EXPECTED)).toEqual({
        ok: false,
        problem: '安装包版本与发布信息不一致',
      });
      expect(await verifyAppPackage(fakeApp(), { ...EXPECTED, version: '0.1.1' })).toEqual({
        ok: false,
        problem: '安装包版本与发布信息不一致',
      });
      const tampered = fakeApp();
      // 签完再改 Info.plist：签名对不上
      execFileSync('plutil', [
        '-insert',
        'Extra',
        '-string',
        'x',
        join(tampered, 'Contents', 'Info.plist'),
      ]);
      expect(await verifyAppPackage(tampered, EXPECTED)).toEqual({
        ok: false,
        problem: '安装包签名校验失败',
      });
      const other = fakeApp();
      const requirement = (await designatedRequirementOf(fakeApp({ marker: 'another' }))) ?? '';
      expect(await verifyAppPackage(other, { ...EXPECTED, requirement })).toEqual({
        ok: false,
        problem: '安装包签名校验失败：不是同一个身份签的',
      });
    },
    SIGNING_TIMEOUT_MS,
  );

  test('没签名的应用读不出身份', async () => {
    const app = join(newDirectory(), 'Unsigned.app');
    mkdirSync(join(app, 'Contents'), { recursive: true });
    expect(await designatedRequirementOf(app)).toBeUndefined();
  });
});

describe('能不能就地换包', () => {
  test('在系统的临时位置跑：先拖进「应用程序」', async () => {
    const home = newDirectory();
    const block = await installBlockOf({
      appBundle: `/private/var/folders/x/AppTranslocation/ABC/d/${APP_NAME}.app`,
      appName: APP_NAME,
      hostHome: home,
    });
    expect(block).toEqual({
      kind: 'translocated',
      message: `先把 ${APP_NAME} 拖进「应用程序」文件夹再更新`,
    });
  });

  test('所在目录写不进：不能装', async () => {
    const home = newDirectory();
    const applications = newDirectory();
    const appBundle = join(applications, `${APP_NAME}.app`);
    mkdirSync(appBundle);
    chmodSync(applications, READ_ONLY_DIRECTORY_MODE);
    expect(await installBlockOf({ appBundle, appName: APP_NAME, hostHome: home })).toEqual({
      kind: 'notWritable',
      message: '这个账号不能往「应用程序」里装，请用管理员账号更新，或者去 GitHub 手动下载',
    });
  });

  test('目录写得进、跟数据目录在同一个卷上：能装（路径带中文和空格也一样）', async () => {
    const home = join(newDirectory(), '我的 数据');
    mkdirSync(home);
    const appBundle = join(newDirectory(), '应用 程序', `${APP_NAME}.app`);
    mkdirSync(appBundle, { recursive: true });
    expect(await installBlockOf({ appBundle, appName: APP_NAME, hostHome: home })).toBeUndefined();
  });
});
