import { describe, expect, test } from 'vitest';
import {
  isCanvasZoomShortcut,
  parseAppBuildInfo,
  parseBackgroundColor,
  parseShortcutOverrides,
} from './desktop-bridge.ts';

/** 主进程那边换好的一次按键：`held` 是按着的修饰键（DOM 的名字）。 */
function pressOf(key: string, code: string, held: readonly string[] = ['Meta']) {
  return { key, code, getModifierState: (modifier: string) => held.includes(modifier) };
}

const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;

describe('主进程收到的快捷键覆盖表（需求 0052）', () => {
  test('每一项是「id → 几个键」，空的是「不用」', () => {
    const overrides = { 'shell:toggleFullScreen': ['Meta+Ctrl+Enter'], 'shell:newTab': [] };
    expect(parseShortcutOverrides(overrides)).toEqual(overrides);
    expect(parseShortcutOverrides({})).toEqual({});
  });

  test.each([[undefined], [null], ['Meta+J'], [['Meta+J']], [{ a: 'Meta+J' }], [{ a: [1] }]])(
    '%j 不是，报错',
    (received) => {
      expect(() => parseShortcutOverrides(received)).toThrow('覆盖表不对');
    },
  );
});

describe('主进程收到的窗口底色（需求 0103）', () => {
  test('#rrggbb 原样收下', () => {
    expect(parseBackgroundColor('#21252b')).toBe('#21252b');
    expect(parseBackgroundColor('#F6F8FA')).toBe('#F6F8FA');
  });

  test.each([[undefined], [null], [0x21252b], ['#fff'], ['#21252b80'], ['rgb(1 2 3)'], ['red']])(
    '%j 不是，报错',
    (received) => {
      expect(() => parseBackgroundColor(received)).toThrow('窗口底色不对');
    },
  );
});

describe('主进程要让给画布的缩放键（需求 0189）', () => {
  test.each([
    ['⌘=', pressOf('=', 'Equal')],
    ['⌘+（按着 Shift）', pressOf('+', 'Equal', ['Meta', 'Shift'])],
    ['⌘-', pressOf('-', 'Minus')],
    ['⌘0', pressOf('0', 'Digit0')],
  ])('%s 是', (_name, press) => {
    expect(isCanvasZoomShortcut(press, MAC_KEYBOARD)).toBe(true);
  });

  test.each([
    ['⌘Q', pressOf('q', 'KeyQ')],
    ['不按 ⌘ 的 =', pressOf('=', 'Equal', [])],
    ['⌃⌘F 全屏', pressOf('f', 'KeyF', ['Meta', 'Control'])],
  ])('%s 不是：照旧给应用菜单', (_name, press) => {
    expect(isCanvasZoomShortcut(press, MAC_KEYBOARD)).toBe(false);
  });

  test('认用户改过的键：⌘0 改成 ⌥⌘0 以后，⌘0 不再让给画布', () => {
    const keyboard = { platform: 'mac', overrides: { 'shell:zoomReset': ['Meta+Alt+0'] } } as const;
    expect(isCanvasZoomShortcut(pressOf('0', 'Digit0'), keyboard)).toBe(false);
    expect(isCanvasZoomShortcut(pressOf('0', 'Digit0', ['Meta', 'Alt']), keyboard)).toBe(true);
  });
});

describe('app.json（需求 0182）', () => {
  const BETA_INFO = {
    format: 2,
    version: '0.1.1-beta',
    channel: 'beta',
    commit: '1a2b3c4d',
    builtAt: '2026-12-10T00:00:00.000Z',
    identity: {
      appName: 'OpenAtelier Beta',
      bundleId: 'com.wolffycode.openatelier.beta',
      hostHomeName: '.openatelier-beta',
    },
    pluginApi: { level: 2, minLevel: 2 },
    hostPluginApi: { level: 2, minLevel: 2 },
    dataFormats: { canvas: 1 },
    hasTestHooks: false,
    releaseKeys: {
      certificateSha1: '00112233445566778899AABBCCDDEEFF00112233',
      indexPublicKey: 'cHVibGljLWtleQ==',
    },
  };

  test('字段都对就原样读出来；没有发版钥匙（ad-hoc 签的包）写 null', () => {
    expect(parseAppBuildInfo(JSON.stringify(BETA_INFO))).toEqual(BETA_INFO);
    const adHoc = { ...BETA_INFO, releaseKeys: null };
    expect(parseAppBuildInfo(JSON.stringify(adHoc))).toEqual(adHoc);
  });

  test('0249 以前的包没有 hostPluginApi：照样读得出（换包以后读「上一个版本」）', () => {
    const { hostPluginApi: _absent, ...beforeHostLevels } = BETA_INFO;
    expect(parseAppBuildInfo(JSON.stringify(beforeHostLevels))).toEqual(beforeHostLevels);
  });

  test.each([
    ['对主机内核的接口级别写了但少一项', { hostPluginApi: { level: 2 } }, 'hostPluginApi.minLevel'],
    ['通道不是那三个之一', { channel: 'nightly' }, 'channel'],
    ['通道跟版本号里的不一样', { channel: 'release' }, 'channel'],
    ['版本号没写通道', { version: '0.1.1' }, 'version'],
    ['格式号是旧的', { format: 1 }, 'format'],
    [
      '没写发版钥匙',
      { releaseKeys: undefined },
      'releaseKeys.certificateSha1、releaseKeys.indexPublicKey',
    ],
    [
      '发版钥匙少了清单公钥',
      { releaseKeys: { certificateSha1: 'AA' } },
      'releaseKeys.indexPublicKey',
    ],
  ])('%s：报出是哪个字段', (_case, change, field) => {
    expect(() => parseAppBuildInfo(JSON.stringify({ ...BETA_INFO, ...change }))).toThrow(
      `不对的字段：${field}`,
    );
  });
});
