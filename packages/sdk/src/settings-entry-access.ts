// 经设置入口做事、读它的状态（需求 0264 审核 S1、0267、0283）：设置是插件，提供方可能不在，门面这时一调就同步抛 `UNAVAILABLE`，
// 所以都先看提供方在不在。不带 React，内核运行时、按键分发和 ui 的钩子都用这一份（需求 0269）
import { createChangeNotifier, type ChangeNotifier } from './notifier.ts';
import type { PageFacade } from './page-contract.ts';
import type { SafeModeApi } from './shell-facades.ts';
import type { SettingsEntryApi, SettingsEntryBadge } from './shell-page-services.ts';
import { defineShellCommands } from './shortcut.ts';
import type { PixelRect } from './window-geometry.ts';

/**
 * 打开设置、再按一次回来的那条外壳命令（需求 0025；0300 从内核挪来这里）：⌘, 照 macOS。内核登记它、按它开关设置，设置在左栏
 * 「回到画布」旁写它现在的键，两边都引这一份，不按命令名认。
 */
export const TOGGLE_SETTINGS_COMMAND = defineShellCommands({
  openSettings: {
    title: { 'zh-CN': '打开设置，再按一次回来', en: 'Open settings, press again to go back' },
    layer: 'global',
    keys: ['Meta+,'],
  },
}).openSettings;

const ONLINE = 'online';
const STARTING = 'starting';
const NOT_WAITING: Promise<void> = Promise.resolve();
const NOT_SUBSCRIBED = (): void => undefined;

function isOnline(entry: PageFacade<SettingsEntryApi>): boolean {
  return entry.status().state === ONLINE;
}

/**
 * 提供方在的时候订 `subscribeEntry`，不在的时候不订（门面这时一调就抛 `UNAVAILABLE`）；提供方来了、走了都重订一次再通知，
 * 渲染里读到的就跟着变（0264 审核 S1：设置变成插件以后提供方可能不在）。
 */
function subscribeWhileOnline(
  entry: PageFacade<SettingsEntryApi>,
  subscribeEntry: (listener: () => void) => () => void,
  listener: () => void,
): () => void {
  let stopEntry = NOT_SUBSCRIBED;
  const follow = (): void => {
    stopEntry();
    stopEntry = isOnline(entry) ? subscribeEntry(listener) : NOT_SUBSCRIBED;
  };
  follow();
  const stopStatus = entry.onStatus(() => {
    follow();
    listener();
  });
  return () => {
    stopStatus();
    stopEntry();
  };
}

/** 此刻设置面板开着没有：提供方不在时当没开，不抛（按键分发这类不在渲染里读的地方用）。 */
export function isSettingsOpenNow(entry: PageFacade<SettingsEntryApi>): boolean {
  return isOnline(entry) && entry.isOpen();
}

/** 正在等设置起来的那一次：起来以后要做的、做完（或开了安全模式页）时完成的 Promise。 */
interface SettingsWaiting {
  act: (entry: PageFacade<SettingsEntryApi>) => void;
  readonly done: Promise<void>;
}

// 按门面记：同一个门面同时只等一次，齿轮、⌘,、菜单、占位上的按钮拿到的是同一个内核门面，看到的是同一次等
const waitings = new WeakMap<PageFacade<SettingsEntryApi>, SettingsWaiting>();
const waitingChanges = new WeakMap<PageFacade<SettingsEntryApi>, ChangeNotifier>();

function waitingChangesOf(entry: PageFacade<SettingsEntryApi>): ChangeNotifier {
  const known = waitingChanges.get(entry);
  if (known !== undefined) {
    return known;
  }
  const created = createChangeNotifier();
  waitingChanges.set(entry, created);
  return created;
}

// 等设置起完（需求 0269）：门面的状态从「还在起」变成别的就定，按那一刻的状态做最后一次要做的。「还在起」一定有尽头：内核的版本组
// 握手、起插件都有上限（client-core 的 ui-group.ts），过了就不再报 starting
function startWaiting(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  act: (entry: PageFacade<SettingsEntryApi>) => void,
): Promise<void> {
  const settled = Promise.withResolvers<void>();
  const waiting: SettingsWaiting = { act, done: settled.promise };
  const finish = (): void => {
    stopStatus();
    waitings.delete(entry);
    waitingChangesOf(entry).notify();
    if (isOnline(entry)) {
      waiting.act(entry);
    } else {
      safeMode.open('settings-missing');
    }
    settled.resolve();
  };
  const stopStatus = entry.onStatus(finish);
  waitings.set(entry, waiting);
  waitingChangesOf(entry).notify();
  return settled.promise;
}

/**
 * 要经设置入口做的事：入口在就照 `act` 做；没人提供时开安全模式页（需求 0267、0283 复审）。设置起不来时插件的事只能在安全模式页里
 * 处理，所以不出提示、也不调设置入口的门面（门面这时一调就同步抛 `UNAVAILABLE`，会从点击处理里冒出去）。设置还在起（门面状态
 * `starting`，需求 0269）时先等它：起来了照 `act` 做，起不来才开安全模式页。等的时候
 * 再来的取代前一个，起来以后只做最后一次（连按两下 ⌘, 不会开了又关；先按 ⌘, 再点「看详情」开到详情）。回的 Promise 在做完（或开了
 * 安全模式页）时完成。⌘,、菜单「设置…」、浮岛齿轮、画布和组件占位上的「去装插件」「安装」「看详情」都走这一个。
 */
export function withSettingsOrSafeMode(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  act: (entry: PageFacade<SettingsEntryApi>) => void,
): Promise<void> {
  const state = entry.status().state;
  if (state === ONLINE) {
    act(entry);
    return NOT_WAITING;
  }
  const waiting = waitings.get(entry);
  if (waiting !== undefined) {
    waiting.act = act;
    return waiting.done;
  }
  if (state !== STARTING) {
    safeMode.open('settings-missing');
    return NOT_WAITING;
  }
  return startWaiting(entry, safeMode, act);
}

/** 此刻是不是在等设置起来（需求 0269，一审 S4）：齿轮据此显出按下的样子，不管是点齿轮、按 ⌘, 还是从菜单开的。 */
export function isWaitingForSettings(entry: PageFacade<SettingsEntryApi>): boolean {
  return waitings.has(entry);
}

/** 订「在不在等设置起来」：开始等、等完了都通知。回取消的函数。 */
export function subscribeSettingsWaiting(
  entry: PageFacade<SettingsEntryApi>,
  listener: () => void,
): () => void {
  return waitingChangesOf(entry).subscribe(listener);
}

/** 开关设置，设置入口不在时开安全模式页、还在起时先等它；`isFromKeyboard` 是用键盘开的（⌘,、菜单），光标放进搜索框。 */
export function toggleSettingsOrSafeMode(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  options: { readonly isFromKeyboard: boolean },
): Promise<void> {
  return withSettingsOrSafeMode(entry, safeMode, (online) => online.toggle(options));
}

/**
 * 设置开着就关上；提供方不在、或者没开就什么都不做，不抛（0283 复审 R1）。切画布、新建画布、开更新面板这些「先回到画布」的操作用：
 * 设置起不来时画布照常。
 */
export function closeSettingsIfOpen(entry: PageFacade<SettingsEntryApi>): void {
  if (isSettingsOpenNow(entry)) {
    entry.close();
  }
}

/**
 * 订设置面板开没开：提供方不在时不订、不抛，来了、走了都重订一次再通知（不在渲染里读、要自己订的地方用，配 {@link isSettingsOpenNow}）。
 * 回取消的函数。
 */
export function subscribeSettingsOpen(
  entry: PageFacade<SettingsEntryApi>,
  listener: () => void,
): () => void {
  return subscribeWhileOnline(entry, (changed) => entry.subscribe(changed), listener);
}

/** 此刻齿轮上的小点：提供方不在时没有点，不抛。 */
export function settingsBadgeNow(entry: PageFacade<SettingsEntryApi>): SettingsEntryBadge {
  return isOnline(entry) ? entry.badge() : null;
}

/** 订齿轮上的小点：提供方不在时不订、不抛，来了、走了都重订一次再通知。回取消的函数。 */
export function subscribeSettingsBadge(
  entry: PageFacade<SettingsEntryApi>,
  listener: () => void,
): () => void {
  return subscribeWhileOnline(entry, (changed) => entry.subscribeBadge(changed), listener);
}

/** 把齿轮的框报给设置入口的那一方：报过的记着，提供方不在时不调，来了再报一次（需求 0269，过渡：0294 齿轮归设置以后删）。 */
export interface SettingsAnchorReporter {
  report(box: PixelRect | null): void;
  /** 不再跟着提供方来去。 */
  stop(): void;
}

/** 建一个 {@link SettingsAnchorReporter}。 */
export function settingsAnchorReporter(
  entry: PageFacade<SettingsEntryApi>,
): SettingsAnchorReporter {
  let lastBox: PixelRect | null = null;
  const send = (): void => {
    if (isOnline(entry)) {
      entry.reportAnchor(lastBox);
    }
  };
  const stopStatus = entry.onStatus(send);
  return {
    report: (box) => {
      lastBox = box;
      send();
    },
    stop: stopStatus,
  };
}
