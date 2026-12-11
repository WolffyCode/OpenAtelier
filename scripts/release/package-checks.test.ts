import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { releaseIconOf } from '@openatelier/desktop/app-icons';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { REPO_PLUGINS_MARKER } from '@openatelier/host/repo-plugins';
import { afterAll, describe, expect, test } from 'vitest';
import {
  checkZip,
  hostTestHookCheckOf,
  repoPluginsCheckOf,
  iconCheckOf,
  readFuses,
  testHookCheckOf,
} from './package-checks.ts';

const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
// electron 包导出的是可执行文件的路径（…/Electron.app/Contents/MacOS/Electron）
const desktopRequire = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));
const electronExecutable: string = desktopRequire('electron');
const ELECTRON_FRAMEWORK = join(
  dirname(dirname(electronExecutable)),
  'Frameworks',
  'Electron Framework.framework',
  'Electron Framework',
);

const directories: string[] = [];

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-package-checks-'));
  directories.push(directory);
  return directory;
}

afterAll(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('Electron 的开关', () => {
  test('按记号后面的格式号、个数一个字节一个读：1 开、0 关、r 拿掉了', () => {
    const binary = Buffer.concat([
      Buffer.from('前面的字节'),
      Buffer.from(SENTINEL),
      Buffer.from([1, 4]),
      Buffer.from('10r1'),
      Buffer.from('后面的字节'),
    ]);
    expect(readFuses(binary)).toEqual([true, false, undefined, true]);
  });

  test('找不到记号就报错，不当成全关', () => {
    expect(() => readFuses(Buffer.from('不是 Electron'))).toThrow('找不到开关的记号');
  });

  test('我们用的这一版 Electron：runAsNode 开、cookieEncryption 关（打包不改它们）', () => {
    const fuses = readFuses(readFileSync(ELECTRON_FRAMEWORK));
    expect(fuses.slice(0, 2)).toEqual([true, false]);
  });
});

function zipOf(flags: readonly string[]): string {
  const directory = newDirectory();
  const file = join(directory, 'file.txt');
  writeFileSync(file, 'x');
  execFileSync('xattr', ['-w', 'com.example.test', '1', file]);
  const zip = join(directory, 'out.zip');
  execFileSync('ditto', ['-c', '-k', ...flags, file, zip]);
  return zip;
}

describe('zip', () => {
  test('不带扩展属性打的 zip 过', () => {
    expect(checkZip(zipOf(['--norsrc', '--noextattr', '--noqtn'])).isPassed).toBe(true);
  });

  test('带着扩展属性打的 zip（有 __MACOSX）不过', () => {
    expect(checkZip(zipOf(['--sequesterRsrc'])).isPassed).toBe(false);
  });
});

describe('测试开关（需求 0226、0225）', () => {
  const withHooks = Buffer.from(`x ${Object.values(TEST_HOOK_VARIABLES).join(' y ')} z`);
  const withoutHooks = Buffer.from('x OPENATELIER_TEST_HIDDEN y');

  test('正式包：一个变量名都不能有', () => {
    expect(testHookCheckOf(withoutHooks, false).isPassed).toBe(true);
    const leaked = testHookCheckOf(withHooks, false);
    expect(leaked.isPassed).toBe(false);
    expect(leaked.detail).toContain('OPENATELIER_TEST_SKIP_HEALTHY_VERSION');
  });

  test('测试包：几个都要在', () => {
    expect(testHookCheckOf(withHooks, true).isPassed).toBe(true);
    expect(testHookCheckOf(withoutHooks, true).isPassed).toBe(false);
  });

  test('host 不管哪种包都不读测试开关：测试用的更新地址也不能在 host.js 里', () => {
    expect(hostTestHookCheckOf(withoutHooks).isPassed).toBe(true);
    const leaked = hostTestHookCheckOf(Buffer.from('x OPENATELIER_UPDATE_BASE_URL y'));
    expect(leaked.isPassed).toBe(false);
    expect(leaked.detail).toBe('OPENATELIER_UPDATE_BASE_URL');
  });

  test('仓库插件这条路不进任何包：开发入口的 host 有它的记号，打包入口的没有（需求 0242）', () => {
    expect(repoPluginsCheckOf(withoutHooks).isPassed).toBe(true);
    const leaked = repoPluginsCheckOf(Buffer.from(`x ${REPO_PLUGINS_MARKER} y`));
    expect(leaked.isPassed).toBe(false);
  });
});

/** 一个只有 Info.plist 和 Resources 的假应用包；目录名带中文和空格，跟用户装的位置一样可能有。 */
function appWithIcon(iconFileKey: string | undefined, icons: Record<string, string>): string {
  const app = join(newDirectory(), '我的 应用', 'OpenAtelier Alpha.app');
  const resources = join(app, 'Contents', 'Resources');
  mkdirSync(resources, { recursive: true });
  const plist = join(app, 'Contents', 'Info.plist');
  execFileSync('plutil', ['-create', 'xml1', plist]);
  if (iconFileKey !== undefined) {
    execFileSync('plutil', ['-insert', 'CFBundleIconFile', '-string', iconFileKey, plist]);
  }
  for (const [name, source] of Object.entries(icons)) {
    copyFileSync(source, join(resources, name));
  }
  return app;
}

describe('软件图标（需求 0234）', () => {
  const alphaIcon = releaseIconOf('alpha');
  const betaIcon = releaseIconOf('beta');

  test('Info.plist 指到的 .icns 在包里、跟这个通道的一样，过', () => {
    const app = appWithIcon('icon.icns', { 'icon.icns': alphaIcon });
    expect(iconCheckOf(app, alphaIcon)).toMatchObject({ isPassed: true, detail: 'icon.icns' });
  });

  test('CFBundleIconFile 不写扩展名时按 .icns 找', () => {
    const app = appWithIcon('icon', { 'icon.icns': alphaIcon });
    expect(iconCheckOf(app, alphaIcon).isPassed).toBe(true);
  });

  test('放的是别的通道的图标，不过', () => {
    const app = appWithIcon('icon.icns', { 'icon.icns': betaIcon });
    expect(iconCheckOf(app, alphaIcon).isPassed).toBe(false);
  });

  test('没写 CFBundleIconFile（Electron 的默认图标），不过', () => {
    const app = appWithIcon(undefined, { 'icon.icns': alphaIcon });
    expect(iconCheckOf(app, alphaIcon)).toMatchObject({
      isPassed: false,
      detail: 'Info.plist 没写 CFBundleIconFile',
    });
  });

  test('指到的文件不在 Resources 下，不过', () => {
    const app = appWithIcon('electron.icns', { 'icon.icns': alphaIcon });
    expect(iconCheckOf(app, alphaIcon)).toMatchObject({
      isPassed: false,
      detail: 'Resources 下没有 electron.icns',
    });
  });

  test('CFBundleIconFile 带目录的，不去包外找，直接不过', () => {
    const app = appWithIcon('../../icon.icns', { 'icon.icns': alphaIcon });
    copyFileSync(alphaIcon, join(app, 'icon.icns'));
    expect(iconCheckOf(app, alphaIcon).isPassed).toBe(false);
  });
});
