import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { rcodesignPath } from './rcodesign.ts';
import {
  appRequirementOf,
  designatedRequirementOf,
  fillHelperExecutables,
  plistValueOf,
  signApp,
  type SigningIdentity,
} from './sign-app.ts';
import { createSigningKeys, KEY_FILES, type SigningConfig } from './signing-keys.ts';

const BUNDLE_ID = 'com.example.openatelier-sign-test';
// 现生成两套证书要几秒；签名、校验也是起进程
const SIGN_TEST_TIMEOUT_MS = 60_000;
// 不在测试里下载：rcodesign 在缓存里才跑（pnpm package:app 第一次会下载、核 sha256）
const hasRcodesign = existsSync(rcodesignPath());

const directories: string[] = [];

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-sign-test-'));
  directories.push(directory);
  return directory;
}

function writePlist(path: string, entries: Readonly<Record<string, string>>): void {
  execFileSync('plutil', ['-create', 'xml1', path]);
  for (const [key, value] of Object.entries(entries)) {
    execFileSync('plutil', ['-insert', key, '-string', value, path]);
  }
}

/** 一个最小的应用包：主程序是系统的 true，带一个没写 CFBundleExecutable 的 Helper（照 Electron 官方包）。 */
function fakeApp(): string {
  const app = join(newDirectory(), 'Sign Test.app');
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  copyFileSync('/usr/bin/true', join(app, 'Contents', 'MacOS', 'Sign Test'));
  writePlist(join(app, 'Contents', 'Info.plist'), {
    CFBundleIdentifier: BUNDLE_ID,
    CFBundleExecutable: 'Sign Test',
    CFBundlePackageType: 'APPL',
  });
  const helper = join(app, 'Contents', 'Frameworks', 'Sign Test Helper.app');
  mkdirSync(join(helper, 'Contents', 'MacOS'), { recursive: true });
  copyFileSync('/usr/bin/true', join(helper, 'Contents', 'MacOS', 'Sign Test Helper'));
  writePlist(join(helper, 'Contents', 'Info.plist'), {
    CFBundleIdentifier: `${BUNDLE_ID}.helper`,
    CFBundlePackageType: 'APPL',
  });
  return app;
}

function identityOf(
  keys: string,
  config: SigningConfig,
  role: 'current' | 'backup',
): SigningIdentity {
  return {
    p12File: join(keys, role, KEY_FILES.p12),
    p12PasswordFile: join(keys, role, KEY_FILES.p12Password),
    certificateSha1s: config.certificates.map((entry) => entry.sha1),
  };
}

function satisfies(app: string, requirement: string): boolean {
  return spawnSync('/usr/bin/codesign', ['--verify', '-R', `=${requirement}`, app]).status === 0;
}

let keys = '';
let config: SigningConfig;

beforeAll(() => {
  keys = newDirectory();
  config = createSigningKeys(keys);
}, SIGN_TEST_TIMEOUT_MS);

afterAll(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('应用认的身份：包名，加上现用或备用证书', () => {
  expect(appRequirementOf('com.wolffycode.openatelier.beta', ['AAA', 'BBB'])).toBe(
    'identifier "com.wolffycode.openatelier.beta" and (certificate leaf = H"aaa" or certificate leaf = H"bbb")',
  );
});

test('Helper 没写 CFBundleExecutable 就按目录名补上，写了的不动', () => {
  const app = fakeApp();
  expect(fillHelperExecutables(app)).toEqual(['Sign Test Helper.app']);
  const plist = join(
    app,
    'Contents',
    'Frameworks',
    'Sign Test Helper.app',
    'Contents',
    'Info.plist',
  );
  expect(plistValueOf(plist, 'CFBundleExecutable')).toBe('Sign Test Helper');
  expect(fillHelperExecutables(app)).toEqual([]);
});

describe.runIf(hasRcodesign)('签名（缓存里有 rcodesign 时跑）', () => {
  test(
    '现用证书签的：严格校验过，签名里认的身份就是「包名 + 现用或备用」',
    () => {
      const app = fakeApp();
      signApp(app, identityOf(keys, config, 'current'));
      const requirement = appRequirementOf(
        BUNDLE_ID,
        identityOf(keys, config, 'current').certificateSha1s,
      );
      expect(designatedRequirementOf(app)).toBe(requirement);
      expect(satisfies(app, requirement)).toBe(true);
    },
    SIGN_TEST_TIMEOUT_MS,
  );

  test(
    '备用证书签的新版，旧版按自己认的身份核得过；别的证书签的核不过',
    () => {
      const requirement = appRequirementOf(
        BUNDLE_ID,
        identityOf(keys, config, 'current').certificateSha1s,
      );
      const byBackup = fakeApp();
      signApp(byBackup, identityOf(keys, config, 'backup'));
      expect(satisfies(byBackup, requirement)).toBe(true);
      const otherKeys = newDirectory();
      const otherConfig = createSigningKeys(otherKeys);
      const byStranger = fakeApp();
      signApp(byStranger, identityOf(otherKeys, otherConfig, 'current'));
      expect(satisfies(byStranger, requirement)).toBe(false);
    },
    SIGN_TEST_TIMEOUT_MS,
  );

  test(
    '没给证书就 ad-hoc 签：校验过，但身份绑在这一版上，正式的身份核不过',
    () => {
      const app = fakeApp();
      signApp(app, undefined);
      expect(designatedRequirementOf(app)).toMatch(/^cdhash H"[0-9a-f]+"/);
      const requirement = appRequirementOf(
        BUNDLE_ID,
        identityOf(keys, config, 'current').certificateSha1s,
      );
      expect(satisfies(app, requirement)).toBe(false);
    },
    SIGN_TEST_TIMEOUT_MS,
  );
});
