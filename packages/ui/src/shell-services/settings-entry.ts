import type {
  PageFacade,
  SafeModeApi,
  SettingsEntryApi,
  SettingsEntryBadge,
} from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';

const ONLINE = 'online';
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

/**
 * 要经设置入口做的事：入口在就照 `act` 做；没人提供时开安全模式页（需求 0267、0283 复审）。设置起不来时插件的事只能在安全模式页里
 * 处理，所以不出提示、也不调设置入口的门面（门面这时一调就同步抛 `UNAVAILABLE`，会从点击处理里冒出去）。⌘,、菜单「设置…」、浮岛
 * 齿轮、画布和组件占位上的「去装插件」「安装」「看详情」都走这一个。
 */
export function withSettingsOrSafeMode(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  act: (entry: PageFacade<SettingsEntryApi>) => void,
): void {
  if (isOnline(entry)) {
    act(entry);
    return;
  }
  safeMode.open('settings-missing');
}

/** 开关设置，设置入口不在时开安全模式页；`isFromKeyboard` 是用键盘开的（⌘,、菜单），光标放进搜索框。 */
export function toggleSettingsOrSafeMode(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  options: { readonly isFromKeyboard: boolean },
): void {
  withSettingsOrSafeMode(entry, safeMode, (online) => online.toggle(options));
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

/** 设置面板开着没有；提供方不在时当没开；变了就重画。 */
export function useIsSettingsOpen(entry: PageFacade<SettingsEntryApi>): boolean {
  const subscribe = useCallback(
    (listener: () => void) => subscribeSettingsOpen(entry, listener),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => isSettingsOpenNow(entry));
}

/** 齿轮上的小点；提供方不在时没有点；变了就重画。 */
export function useSettingsEntryBadge(entry: PageFacade<SettingsEntryApi>): SettingsEntryBadge {
  const subscribe = useCallback(
    (listener: () => void) =>
      subscribeWhileOnline(entry, (changed) => entry.subscribeBadge(changed), listener),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => (isOnline(entry) ? entry.badge() : null));
}
