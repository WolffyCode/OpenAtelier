import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, test, vi } from 'vitest';
import {
  appMenuTemplate,
  menuLocaleOf,
  RESTART_CONFIRM,
  restartDialogOf,
  SWAP_BACK_CONFIRM,
  swapBackDialogOf,
  swapBackRefusedDialogOf,
} from './app-menu.ts';

const PREVIOUS = { version: '0.2.9-beta', canvasFormat: 3 };
const APP_NAME = 'OpenAtelier Beta';

function noActions() {
  return {
    openSettings: vi.fn<() => void>(),
    recoverPlugins: vi.fn<() => void>(),
    checkForUpdates: vi.fn<() => void>(),
    swapBack: vi.fn<() => void>(),
    restart: vi.fn<(isSafeMode: boolean) => void>(),
  };
}

describe('菜单文案跟系统语言（需求 0227）', () => {
  test('系统首选语言第一个是中文才用中文，别的都是英文', () => {
    expect(menuLocaleOf(['zh-Hans-CN', 'en-US'])).toBe('zh-CN');
    expect(menuLocaleOf(['ZH-Hant-TW'])).toBe('zh-CN');
    expect(menuLocaleOf(['en-US', 'zh-Hans-CN'])).toBe('en');
    expect(menuLocaleOf([])).toBe('en');
  });
});

describe('应用菜单的模板', () => {
  test('应用、编辑、显示、窗口四组，没有文件那一组', () => {
    const template = appMenuTemplate({
      locale: 'zh-CN',
      appName: APP_NAME,
      hasPrevious: true,
      isSafeMode: false,
      actions: noActions(),
    });

    expect(template.map((menu) => menu.role)).toEqual([
      'appMenu',
      'editMenu',
      'viewMenu',
      'windowMenu',
    ]);
  });

  test('「设置…」写着 ⌘, 但不占键；「插件恢复…」；平时是「以安全模式重新启动」，安全模式下换成「正常重新启动」（需求 0267）', () => {
    const actions = noActions();
    const itemsOf = (isSafeMode: boolean) => {
      const [appMenu] = appMenuTemplate({
        locale: 'zh-CN',
        appName: APP_NAME,
        hasPrevious: true,
        isSafeMode,
        actions,
      });
      return Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];
    };
    const normal = itemsOf(false);
    const settings = normal.find((item) => item.id === 'settings');
    expect(settings).toMatchObject({
      label: '设置…',
      accelerator: 'Command+,',
      registerAccelerator: false,
    });
    expect(settings?.click).toBe(actions.openSettings);
    expect(normal.find((item) => item.id === 'recover-plugins')?.click).toBe(
      actions.recoverPlugins,
    );
    const restart = normal.find((item) => item.id === 'restart');
    expect(restart?.label).toBe('以安全模式重新启动');
    const safe = itemsOf(true).find((item) => item.id === 'restart');
    expect(safe?.label).toBe('正常重新启动');
    // 点击只看调了哪个动作，不用真的菜单项、窗口、事件
    for (const item of [restart, safe]) {
      if (item?.click !== undefined) {
        Reflect.apply(item.click, undefined, []);
      }
    }
    expect(actions.restart.mock.calls).toEqual([[true], [false]]);
  });

  test('「检查更新…」「回到上一个版本…」在设置两项下面，其余照默认', () => {
    const actions = noActions();
    const [appMenu] = appMenuTemplate({
      locale: 'zh-CN',
      appName: APP_NAME,
      hasPrevious: true,
      isSafeMode: false,
      actions,
    });
    const items = Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];

    expect(items.map((item) => item.role ?? item.label ?? item.type)).toEqual([
      'about',
      'separator',
      '设置…',
      '插件恢复…',
      'separator',
      '检查更新…',
      '回到上一个版本…',
      'separator',
      '以安全模式重新启动',
      'separator',
      'services',
      'separator',
      'hide',
      'hideOthers',
      'unhide',
      'separator',
      'quit',
    ]);
    expect(items[6]?.enabled).toBe(true);
    expect(items[5]?.click).toBe(actions.checkForUpdates);
    expect(items[6]?.click).toBe(actions.swapBack);
  });

  test('没有上一个版本时「回到上一个版本…」是灰的；英文系统用英文', () => {
    const [appMenu] = appMenuTemplate({
      locale: 'en',
      appName: APP_NAME,
      hasPrevious: false,
      isSafeMode: false,
      actions: noActions(),
    });
    const items = Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];

    expect(items[5]?.label).toBe('Check for Updates…');
    expect(items[6]).toMatchObject({ label: 'Go Back to Previous Version…', enabled: false });
  });
});

/** 模板里每一项的标签（分隔线不算），子菜单的展开在后面。 */
function labelsOf(items: readonly MenuItemConstructorOptions[]): string[] {
  return items.flatMap((item) => {
    const own = item.type === 'separator' ? [] : [item.label ?? ''];
    const children = Array.isArray(item.submenu) ? labelsOf(item.submenu) : [];
    return [...own, ...children];
  });
}

describe('系统自带那几项也跟系统语言（不中英混排）', () => {
  test('中文系统：每一项都有中文标签，没有一项是英文', () => {
    const template = appMenuTemplate({
      locale: 'zh-CN',
      appName: APP_NAME,
      hasPrevious: true,
      isSafeMode: false,
      actions: noActions(),
    });
    const labels = labelsOf(template);

    expect(template.map((menu) => menu.label)).toEqual([undefined, '编辑', '显示', '窗口']);
    expect(labels).toEqual(
      expect.arrayContaining([
        `关于 ${APP_NAME}`,
        `隐藏 ${APP_NAME}`,
        `退出 ${APP_NAME}`,
        '拷贝',
        '前置全部窗口',
      ]),
    );
    // 应用名里本来就有英文，去掉它再看
    const withoutAppName = labels.map((label) => label.replace(APP_NAME, ''));
    expect(withoutAppName.filter((label) => /[A-Za-z]/.test(label))).toEqual([]);
  });

  test('英文系统：跟 Electron 默认的叫法一样', () => {
    const template = appMenuTemplate({
      locale: 'en',
      appName: APP_NAME,
      hasPrevious: true,
      isSafeMode: false,
      actions: noActions(),
    });

    expect(template.map((menu) => menu.label)).toEqual([undefined, 'Edit', 'View', 'Window']);
    expect(labelsOf(template)).toEqual(
      expect.arrayContaining([
        `About ${APP_NAME}`,
        'Hide Others',
        'Show All',
        'Bring All to Front',
      ]),
    );
  });
});

describe('「回到上一个版本…」的系统对话框', () => {
  test('写要回到哪一版、会重启、对话会被打断；默认按钮是回去，取消是第二个', () => {
    const dialog = swapBackDialogOf({
      locale: 'zh-CN',
      previous: PREVIOUS,
      current: '0.3.0-beta',
      isCanvasCleared: false,
    });

    expect(dialog.message).toBe('回到 0.2.9-beta？');
    expect(dialog.detail?.split('\n')).toEqual([
      '软件会关掉再打开，大约十几秒',
      '正在跑的对话会被打断；对话记录还在，重新打开后能接着聊',
    ]);
    expect(dialog.buttons).toEqual(['回到这一版', '取消']);
    expect(dialog.defaultId).toBe(SWAP_BACK_CONFIRM);
    expect(dialog.cancelId).toBe(1);
  });

  test('上一个版本的画布格式不一样：加一句画布会清空，没有「起不来自动回去」', () => {
    const dialog = swapBackDialogOf({
      locale: 'zh-CN',
      previous: PREVIOUS,
      current: '0.3.0-beta',
      isCanvasCleared: true,
    });

    expect(dialog.detail).toContain('画布布局会清空（这一版的画布格式变了）');
    expect(dialog.detail).not.toContain('自动回到');
  });

  test('回不去时照原话写原因', () => {
    expect(swapBackRefusedDialogOf('zh-CN', '上一个版本的签名对不上')).toEqual({
      type: 'warning',
      message: '没能回到上一个版本',
      detail: '上一个版本的签名对不上',
    });
  });
});

describe('菜单的重新启动先确认（需求 0267 一审 S2）', () => {
  test('写要换到哪个模式，说会关掉再打开、正在跑的对话会停；第一个按钮是重新启动', () => {
    const safe = restartDialogOf('zh-CN', true);
    expect(safe.message).toBe('以安全模式重新启动？');
    expect(safe.detail).toContain('软件会关掉再打开');
    expect(safe.detail).toContain('正在跑的对话会被打断');
    expect(safe.buttons).toEqual(['重新启动', '取消']);
    expect(safe.defaultId).toBe(RESTART_CONFIRM);
    expect(restartDialogOf('en', false).message).toBe('Restart normally?');
  });
});
