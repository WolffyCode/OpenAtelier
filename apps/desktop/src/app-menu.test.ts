import { describe, expect, test, vi } from 'vitest';
import {
  appMenuTemplate,
  menuLocaleOf,
  SWAP_BACK_CONFIRM,
  swapBackDialogOf,
  swapBackRefusedDialogOf,
} from './app-menu.ts';

const PREVIOUS = { version: '0.2.9-beta', canvasFormat: 3 };

function noActions() {
  return { checkForUpdates: vi.fn<() => void>(), swapBack: vi.fn<() => void>() };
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
    const template = appMenuTemplate({ locale: 'zh-CN', hasPrevious: true, actions: noActions() });

    expect(template.map((menu) => menu.role)).toEqual([
      'appMenu',
      'editMenu',
      'viewMenu',
      'windowMenu',
    ]);
  });

  test('「检查更新…」「回到上一个版本…」紧跟在关于下面，其余照默认', () => {
    const actions = noActions();
    const [appMenu] = appMenuTemplate({ locale: 'zh-CN', hasPrevious: true, actions });
    const items = Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];

    expect(items.map((item) => item.role ?? item.label ?? item.type)).toEqual([
      'about',
      '检查更新…',
      '回到上一个版本…',
      'separator',
      'services',
      'separator',
      'hide',
      'hideOthers',
      'unhide',
      'separator',
      'quit',
    ]);
    expect(items[2]?.enabled).toBe(true);
    expect(items[1]?.click).toBe(actions.checkForUpdates);
    expect(items[2]?.click).toBe(actions.swapBack);
  });

  test('没有上一个版本时「回到上一个版本…」是灰的；英文系统用英文', () => {
    const [appMenu] = appMenuTemplate({ locale: 'en', hasPrevious: false, actions: noActions() });
    const items = Array.isArray(appMenu?.submenu) ? appMenu.submenu : [];

    expect(items[1]?.label).toBe('Check for Updates…');
    expect(items[2]).toMatchObject({ label: 'Go Back to Previous Version…', enabled: false });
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
