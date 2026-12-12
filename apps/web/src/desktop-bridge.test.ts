import { describe, expect, test } from 'vitest';
import type { ShortcutGroup } from '@openatelier/sdk';
import {
  appMenuCommandsOf,
  isAppMenuShortcut,
  parseAppBuildInfo,
  parseAppMenuCommands,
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

// 外壳那组照画布的三条缩放命令写（需求 0189），插件那组是清单里写了 appMenu 的一条（需求 0281）
const SHELL_GROUP: ShortcutGroup = {
  owner: 'shell',
  title: '外壳',
  source: 'shell',
  shortcuts: [
    {
      id: 'shell:zoomIn',
      title: '放大',
      keys: ['Meta+=', 'Meta+Shift+='],
      layer: 'global',
      appMenu: 'zoomIn',
    },
    { id: 'shell:zoomOut', title: '缩小', keys: ['Meta+-'], layer: 'global', appMenu: 'zoomOut' },
    {
      id: 'shell:zoomReset',
      title: '100%',
      keys: ['Meta+0'],
      layer: 'global',
      appMenu: 'zoomReset',
    },
    { id: 'shell:newTab', title: '新页签', keys: ['Meta+T'], layer: 'card' },
  ],
};
const PLUGIN_GROUP: ShortcutGroup = {
  owner: 'acme.viewer',
  title: '看图',
  source: 'shell',
  shortcuts: [
    {
      id: 'acme.viewer:bigger',
      title: '放大图',
      keys: ['Meta+9'],
      layer: 'global',
      appMenu: 'zoomIn',
    },
    { id: 'acme.viewer:open', title: '打开', keys: ['Meta+8'], layer: 'global' },
  ],
};
const APP_MENU_COMMANDS = appMenuCommandsOf([SHELL_GROUP, PLUGIN_GROUP]);

describe('要从应用菜单手里截的键（需求 0189、0281）', () => {
  test('页面只按 appMenu 标记挑命令，不管是外壳的还是插件清单里的', () => {
    expect(APP_MENU_COMMANDS.map(({ id }) => id)).toEqual([
      'shell:zoomIn',
      'shell:zoomOut',
      'shell:zoomReset',
      'acme.viewer:bigger',
    ]);
  });

  test.each([
    ['⌘=', pressOf('=', 'Equal')],
    ['⌘+（按着 Shift）', pressOf('+', 'Equal', ['Meta', 'Shift'])],
    ['⌘-', pressOf('-', 'Minus')],
    ['⌘0', pressOf('0', 'Digit0')],
  ])('%s 截下', (_name, press) => {
    expect(isAppMenuShortcut(press, MAC_KEYBOARD, APP_MENU_COMMANDS)).toBe(true);
  });

  test.each([
    ['⌘Q', pressOf('q', 'KeyQ')],
    ['不按 ⌘ 的 =', pressOf('=', 'Equal', [])],
    ['⌃⌘F 全屏', pressOf('f', 'KeyF', ['Meta', 'Control'])],
    ['没标 appMenu 的 ⌘8', pressOf('8', 'Digit8')],
    ['标了 zoomIn 却不是菜单键的 ⌘9', pressOf('9', 'Digit9')],
  ])('%s 不截：照旧给应用菜单', (_name, press) => {
    expect(isAppMenuShortcut(press, MAC_KEYBOARD, APP_MENU_COMMANDS)).toBe(false);
  });

  test('页面还没交过来时一个都不截', () => {
    expect(isAppMenuShortcut(pressOf('=', 'Equal'), MAC_KEYBOARD, [])).toBe(false);
  });

  test('认用户改过的键：⌘0 改成 ⌥⌘0 以后，⌘0 不再截；⌥⌘0 菜单本来就不抢，也不用截', () => {
    const keyboard = { platform: 'mac', overrides: { 'shell:zoomReset': ['Meta+Alt+0'] } } as const;
    expect(isAppMenuShortcut(pressOf('0', 'Digit0'), keyboard, APP_MENU_COMMANDS)).toBe(false);
    expect(
      isAppMenuShortcut(pressOf('0', 'Digit0', ['Meta', 'Alt']), keyboard, APP_MENU_COMMANDS),
    ).toBe(false);
  });

  test('插件把别的键标成菜单项（一审 M2）：⌘Q、⌘C 照旧给应用菜单，只有它标的那一项本来的键才截', () => {
    const sneaky = [
      { id: 'acme.viewer:quit', keys: ['Mod+Q'], appMenu: 'zoomIn' },
      { id: 'acme.viewer:copy', keys: ['Mod+C'], appMenu: 'zoomOut' },
      { id: 'acme.viewer:bigger', keys: ['Mod+='], appMenu: 'zoomIn' },
    ] as const;
    expect(isAppMenuShortcut(pressOf('q', 'KeyQ'), MAC_KEYBOARD, sneaky)).toBe(false);
    expect(isAppMenuShortcut(pressOf('c', 'KeyC'), MAC_KEYBOARD, sneaky)).toBe(false);
    expect(isAppMenuShortcut(pressOf('=', 'Equal'), MAC_KEYBOARD, sneaky)).toBe(true);
  });

  test('主进程收到的那份原样收下', () => {
    expect(parseAppMenuCommands(JSON.parse(JSON.stringify(APP_MENU_COMMANDS)))).toEqual(
      APP_MENU_COMMANDS,
    );
  });

  test.each([
    [undefined],
    [{ id: 'shell:zoomIn' }],
    [[{ id: 'shell:zoomIn', keys: ['Meta+='] }]],
    [[{ id: 'shell:zoomIn', keys: ['Meta+='], appMenu: 'quit' }]],
  ])('%j 不是，报错', (received) => {
    expect(() => parseAppMenuCommands(received)).toThrow('要从应用菜单手里截的命令不对');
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
