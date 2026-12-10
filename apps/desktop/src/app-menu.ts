import type { Locale, PreviousRelease } from '@openatelier/protocol';
import { formatMessage } from '@openatelier/sdk';
import {
  confirmationLines,
  updateMessages,
  type UpdateText,
} from '@openatelier/workbench/update-text';
import type { MenuItemConstructorOptions, MessageBoxOptions } from 'electron';

/**
 * Mac 客户端的应用菜单（需求 0227，设计第 9.4 节）：应用菜单里「关于」下面加「检查更新…」「回到上一个版本…」，其余照
 * Electron 默认（服务、隐藏、退出）；再留编辑、显示、窗口三组，不要文件那一组（⌘W 一向由页面截下，文件组里只有关窗口）。
 * 这里只出模板和对话框内容，都是纯函数；建菜单、弹对话框、调换包在 main.ts。菜单文案跟系统语言，不跟应用里的语言设置：
 * 主进程不读配置，菜单建好就不再重建。
 */

const CHINESE_PREFIX = 'zh';
const SEPARATOR: MenuItemConstructorOptions = { type: 'separator' };
// 「回到上一个版本…」对话框的两个按钮：第 0 个是回去，第 1 个是取消（Esc、关掉对话框都算取消）
export const SWAP_BACK_CONFIRM = 0;
const SWAP_BACK_CANCEL = 1;

/** 系统首选语言（`app.getPreferredSystemLanguages()`）里第一个是中文就用中文，否则英文。 */
export function menuLocaleOf(systemLanguages: readonly string[]): Locale {
  const [first] = systemLanguages;
  return first?.toLowerCase().startsWith(CHINESE_PREFIX) === true ? 'zh-CN' : 'en';
}

/** 菜单两项点了以后做什么。 */
export interface AppMenuActions {
  /** 通知页面打开浮岛的更新面板、手动查一次。 */
  readonly checkForUpdates: () => void;
  /** 弹系统对话框确认，确认了就换回上一个版本。 */
  readonly swapBack: () => void;
}

/** 整个应用菜单的模板。`hasPrevious` 为假时「回到上一个版本…」是灰的。 */
export function appMenuTemplate(input: {
  readonly locale: Locale;
  readonly hasPrevious: boolean;
  readonly actions: AppMenuActions;
}): MenuItemConstructorOptions[] {
  const text = updateMessages.pick(input.locale);
  const appMenu: MenuItemConstructorOptions = {
    role: 'appMenu',
    submenu: [
      { role: 'about' },
      {
        id: 'check-for-updates',
        label: text.menuCheckForUpdates,
        click: input.actions.checkForUpdates,
      },
      {
        id: 'swap-back',
        label: text.menuSwapBack,
        enabled: input.hasPrevious,
        click: input.actions.swapBack,
      },
      SEPARATOR,
      { role: 'services' },
      SEPARATOR,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      SEPARATOR,
      { role: 'quit' },
    ],
  };
  return [appMenu, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }];
}

/** 「回到上一个版本…」的确认对话框：说的跟浮岛确认卡回到那一版时一样。 */
export function swapBackDialogOf(input: {
  readonly locale: Locale;
  readonly previous: PreviousRelease;
  readonly current: string;
  readonly isCanvasCleared: boolean;
}): MessageBoxOptions {
  const text: UpdateText = updateMessages.pick(input.locale);
  const lines = confirmationLines(text, {
    kind: 'swapBack',
    isCanvasCleared: input.isCanvasCleared,
    current: input.current,
  });
  return {
    type: 'question',
    message: formatMessage(text.updateConfirmSwapBack, { version: input.previous.version }),
    detail: lines.join('\n'),
    buttons: [text.updateConfirmGoBack, text.updateCancel],
    defaultId: SWAP_BACK_CONFIRM,
    cancelId: SWAP_BACK_CANCEL,
  };
}

/** 回不去（没有上一个、包不对、位置不对……）时告诉用户原因，原因照换包那边给的原话。 */
export function swapBackRefusedDialogOf(locale: Locale, reason: string): MessageBoxOptions {
  const text = updateMessages.pick(locale);
  return { type: 'warning', message: text.menuSwapBackRefused, detail: reason };
}
