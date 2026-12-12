import type { Locale, PreviousRelease } from '@openatelier/protocol';
import { formatMessage } from '@openatelier/sdk';
import {
  confirmationLines,
  updateMessages,
  type UpdateText,
} from '@openatelier/workbench/update-text';
import type { MenuItemConstructorOptions, MessageBoxOptions } from 'electron';
import { appMenuMessages, type AppMenuText } from './app-menu-text.ts';

/**
 * Mac 客户端的应用菜单（需求 0227，设计第 9.4 节）：应用菜单里「关于」下面加「设置…」「插件恢复…」（需求 0267）、「检查更新…」
 * 「回到上一个版本…」、换模式重新启动（需求 0267），其余照
 * Electron 默认（服务、隐藏、退出）；再留编辑、显示、窗口三组，不要文件那一组（⌘W 一向由页面截下，文件组里只有关窗口）。
 * 这里只出模板和对话框内容，都是纯函数；建菜单、弹对话框、调换包在 main.ts。菜单文案（连同系统自带那几项）都跟系统语言，
 * 不跟应用里的语言设置：主进程不读配置，菜单建好就不再重建。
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

// 「设置…」上写的键：只显示、不占（registerAccelerator: false），⌘, 照旧落到页面，由页面的按键分发接，用户改过的键照旧
const SETTINGS_ACCELERATOR = 'Command+,';

/** 菜单里自己加的几项点了以后做什么。 */
export interface AppMenuActions {
  /** 通知页面打开设置（跟按 ⌘, 走同一条路，设置入口不在时开安全模式页，需求 0267）。 */
  readonly openSettings: () => void;
  /** 通知页面打开安全模式页（需求 0267）。 */
  readonly recoverPlugins: () => void;
  /** 通知页面打开浮岛的更新面板、手动查一次。 */
  readonly checkForUpdates: () => void;
  /** 弹系统对话框确认，确认了就换回上一个版本。 */
  readonly swapBack: () => void;
  /** 整个重开应用：`isSafeMode` 为真是以安全模式重开（需求 0267）。 */
  readonly restart: (isSafeMode: boolean) => void;
}

/** 「设置…」「插件恢复…」两项（需求 0267）。 */
function recoveryItemsOf(text: AppMenuText, actions: AppMenuActions): MenuItemConstructorOptions[] {
  return [
    {
      id: 'settings',
      label: text.settings,
      accelerator: SETTINGS_ACCELERATOR,
      registerAccelerator: false,
      click: actions.openSettings,
    },
    { id: 'recover-plugins', label: text.recoverPlugins, click: actions.recoverPlugins },
  ];
}

/** 安全模式下是「正常重新启动」，平时是「以安全模式重新启动」（需求 0267）。 */
function restartItemOf(
  text: AppMenuText,
  actions: AppMenuActions,
  isSafeMode: boolean,
): MenuItemConstructorOptions {
  return {
    id: 'restart',
    label: isSafeMode ? text.restartNormally : text.restartInSafeMode,
    click: () => actions.restart(!isSafeMode),
  };
}

/**
 * 应用那一组：「关于」下面是「设置…」「插件恢复…」，再是软件更新的两项、换模式重新启动，最后服务、隐藏、退出。`hasPrevious`
 * 为假时「回到上一个版本…」是灰的。
 */
function appMenuOf(input: {
  readonly text: AppMenuText;
  readonly appName: string;
  readonly hasPrevious: boolean;
  readonly isSafeMode: boolean;
  readonly actions: AppMenuActions;
  readonly locale: Locale;
}): MenuItemConstructorOptions {
  const { text, appName } = input;
  const update = updateMessages.pick(input.locale);
  return {
    role: 'appMenu',
    submenu: [
      { role: 'about', label: formatMessage(text.about, { appName }) },
      SEPARATOR,
      ...recoveryItemsOf(text, input.actions),
      SEPARATOR,
      {
        id: 'check-for-updates',
        label: update.menuCheckForUpdates,
        click: input.actions.checkForUpdates,
      },
      {
        id: 'swap-back',
        label: update.menuSwapBack,
        enabled: input.hasPrevious,
        click: input.actions.swapBack,
      },
      SEPARATOR,
      restartItemOf(text, input.actions, input.isSafeMode),
      SEPARATOR,
      { role: 'services', label: text.services },
      SEPARATOR,
      { role: 'hide', label: formatMessage(text.hide, { appName }) },
      { role: 'hideOthers', label: text.hideOthers },
      { role: 'unhide', label: text.unhide },
      SEPARATOR,
      { role: 'quit', label: formatMessage(text.quit, { appName }) },
    ],
  };
}

/** 编辑那一组：照 Electron 默认的编辑菜单，只是标签跟系统语言。 */
function editMenuOf(text: AppMenuText): MenuItemConstructorOptions {
  return {
    role: 'editMenu',
    label: text.edit,
    submenu: [
      { role: 'undo', label: text.undo },
      { role: 'redo', label: text.redo },
      SEPARATOR,
      { role: 'cut', label: text.cut },
      { role: 'copy', label: text.copy },
      { role: 'paste', label: text.paste },
      { role: 'pasteAndMatchStyle', label: text.pasteAndMatchStyle },
      { role: 'delete', label: text.delete },
      { role: 'selectAll', label: text.selectAll },
      SEPARATOR,
      {
        label: text.substitutions,
        submenu: [
          { role: 'showSubstitutions', label: text.showSubstitutions },
          SEPARATOR,
          { role: 'toggleSmartQuotes', label: text.smartQuotes },
          { role: 'toggleSmartDashes', label: text.smartDashes },
          { role: 'toggleTextReplacement', label: text.textReplacement },
        ],
      },
      {
        label: text.speech,
        submenu: [
          { role: 'startSpeaking', label: text.startSpeaking },
          { role: 'stopSpeaking', label: text.stopSpeaking },
        ],
      },
    ],
  };
}

/** 显示那一组：照 Electron 默认。⌘= ⌘- ⌘0 归画布，由 main.ts 在按键时让菜单不接，不在这里改。 */
function viewMenuOf(text: AppMenuText): MenuItemConstructorOptions {
  return {
    role: 'viewMenu',
    label: text.view,
    submenu: [
      { role: 'reload', label: text.reload },
      { role: 'forceReload', label: text.forceReload },
      { role: 'toggleDevTools', label: text.toggleDevTools },
      SEPARATOR,
      { role: 'resetZoom', label: text.resetZoom },
      { role: 'zoomIn', label: text.zoomIn },
      { role: 'zoomOut', label: text.zoomOut },
      SEPARATOR,
      { role: 'togglefullscreen', label: text.toggleFullScreen },
    ],
  };
}

/** 窗口那一组：照 Electron 默认。 */
function windowMenuOf(text: AppMenuText): MenuItemConstructorOptions {
  return {
    role: 'windowMenu',
    label: text.window,
    submenu: [
      { role: 'minimize', label: text.minimize },
      { role: 'zoom', label: text.zoom },
      SEPARATOR,
      { role: 'front', label: text.front },
    ],
  };
}

/**
 * 整个应用菜单的模板：应用、编辑、显示、窗口四组，没有文件组。每一项都配上跟系统语言的标签：Electron 给系统自带项的默认
 * 标签只有英文，不配的话中文系统下会中英混排。
 */
export function appMenuTemplate(input: {
  readonly locale: Locale;
  readonly appName: string;
  readonly hasPrevious: boolean;
  /** 这次是以安全模式启动的（需求 0267）。 */
  readonly isSafeMode: boolean;
  readonly actions: AppMenuActions;
}): MenuItemConstructorOptions[] {
  const text = appMenuMessages.pick(input.locale);
  return [appMenuOf({ ...input, text }), editMenuOf(text), viewMenuOf(text), windowMenuOf(text)];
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

// 「以安全模式重新启动」「正常重新启动」对话框的两个按钮：第 0 个是重新启动，第 1 个是取消（Esc、关掉对话框都算取消）
export const RESTART_CONFIRM = 0;
const RESTART_CANCEL = 1;

/**
 * 菜单「以安全模式重新启动」「正常重新启动」的确认对话框（需求 0267 一审 S2）：说的跟装更新那张确认卡一样，会关掉再打开、
 * 正在跑的对话会停。`isSafeMode` 是要换到的模式。
 */
export function restartDialogOf(locale: Locale, isSafeMode: boolean): MessageBoxOptions {
  const text = appMenuMessages.pick(locale);
  const update = updateMessages.pick(locale);
  return {
    type: 'question',
    message: isSafeMode ? text.restartInSafeModeConfirm : text.restartNormallyConfirm,
    detail: confirmationLines(update, {
      kind: 'restart',
      isCanvasCleared: false,
      current: '',
    }).join('\n'),
    buttons: [text.restartConfirm, text.restartCancel],
    defaultId: RESTART_CONFIRM,
    cancelId: RESTART_CANCEL,
  };
}
