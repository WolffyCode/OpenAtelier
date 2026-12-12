// 经设置入口做事、读它的状态（需求 0264 审核 S1、0267、0283）：设置是插件，提供方可能不在，门面这时一调就同步抛 `UNAVAILABLE`，
// 所以都先看提供方在不在。不带 React，内核运行时、按键分发和 ui 的钩子都用这一份（需求 0269）
import type { PageFacade } from './page-contract.ts';
import type { SafeModeApi } from './shell-facades.ts';
import type { SettingsEntryApi, SettingsEntryBadge } from './shell-page-services.ts';
import type { PixelRect } from './window-geometry.ts';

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

// 正在等设置起来的那一次（按门面记）：等的时候再点、再按不再排一次，不然起来以后开了又关
const waiting = new WeakMap<PageFacade<SettingsEntryApi>, Promise<void>>();

// 等设置起完（需求 0269）：门面的状态从「还在起」变成别的就定，加载器 10 秒内一定给结果
function afterStarting(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  act: (entry: PageFacade<SettingsEntryApi>) => void,
): Promise<void> {
  const settled = Promise.withResolvers<void>();
  const stop = entry.onStatus((status) => {
    stop();
    waiting.delete(entry);
    if (status.state === ONLINE) {
      act(entry);
    } else {
      safeMode.open('settings-missing');
    }
    settled.resolve();
  });
  waiting.set(entry, settled.promise);
  return settled.promise;
}

/**
 * 要经设置入口做的事：入口在就照 `act` 做；没人提供时开安全模式页（需求 0267、0283 复审）。设置起不来时插件的事只能在安全模式页里
 * 处理，所以不出提示、也不调设置入口的门面（门面这时一调就同步抛 `UNAVAILABLE`，会从点击处理里冒出去）。设置还在起（门面状态
 * `starting`，需求 0269）时先等它：起来了照 `act` 做，起不来才开安全模式页；等的时候再来的不另排。回的 Promise 在做完（或开了
 * 安全模式页）时完成，按钮据此在等的时候显出按下的样子。⌘,、菜单「设置…」、浮岛齿轮、画布和组件占位上的「去装插件」「安装」
 * 「看详情」都走这一个。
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
  if (state !== STARTING) {
    safeMode.open('settings-missing');
    return NOT_WAITING;
  }
  return waiting.get(entry) ?? afterStarting(entry, safeMode, act);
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

/** 把齿轮的框报给设置入口的那一方：报过的记着，提供方不在时不调，来了再报一次（需求 0269，过渡：0276 删）。 */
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
