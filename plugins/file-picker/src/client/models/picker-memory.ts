// 这一版只记在内存里，刷新就没了：插件还没有自己的存储，等有了再持久化（需求 0035「已定的默认」）
import type { FsSort, HostId } from '@openatelier/sdk';
import type { PickerView } from './key-table.ts';
import type { PickerClipboard } from './picker-clipboard.ts';

/** 弹框的大小，像素。 */
export interface PickerSize {
  readonly width: number;
  readonly height: number;
}

/** 全局一份、跟着人走的看法：图标、列表还是分栏，排序，显不显示隐藏文件，拖出来的弹框大小（`null` 是默认大小）。 */
export interface PickerPreferences {
  readonly view: PickerView;
  readonly order: FsSort;
  readonly shouldShowHidden: boolean;
  readonly size: PickerSize | null;
}

/** 最近选过的一个目录：路径和显示的名字。 */
export interface RecentDirectory {
  readonly path: string;
  readonly name: string;
}

/**
 * 选择器记住的东西：每种用法（`rememberKey`）在每台电脑上停在哪个目录、每台电脑最近选过的目录、全局的看法，
 * 以及剪贴板（关了选择器再开还能贴）。
 */
export interface PickerMemory {
  lastDirectory(place: {
    readonly hostId: HostId;
    readonly rememberKey: string;
  }): string | undefined;
  rememberDirectory(
    place: { readonly hostId: HostId; readonly rememberKey: string },
    path: string,
  ): void;
  /** 这台电脑上最近选过的目录，最近的在前。 */
  recentDirectories(hostId: HostId): readonly RecentDirectory[];
  /** 在这台电脑上选了一个目录：挪到最近使用的最前面，只留最近的几个。 */
  rememberRecent(hostId: HostId, recent: RecentDirectory): void;
  preferences(): PickerPreferences;
  updatePreferences(change: Partial<PickerPreferences>): void;
  /** 剪贴板里记着的东西，空着是 `null`。 */
  clipboard(): PickerClipboard | null;
  setClipboard(clipboard: PickerClipboard | null): void;
}

// 照界面设计第 3 节：列表是默认的看法，按名称升序，不显示隐藏文件
const DEFAULT_PREFERENCES: PickerPreferences = {
  view: 'list',
  order: { by: 'name', dir: 'asc' },
  shouldShowHidden: false,
  size: null,
};

// 照界面设计第 3 节：左栏的最近使用只列这么多
const RECENT_LIMIT = 5;

// hostId 和 rememberKey 都不含换行
function keyOf(place: { readonly hostId: HostId; readonly rememberKey: string }): string {
  return `${place.hostId}\n${place.rememberKey}`;
}

/** 建一份选择器的记忆；插件装上时建一份，这个插件开的每个选择器共用。 */
export function createPickerMemory(): PickerMemory {
  const directories = new Map<string, string>();
  const recentsByHost = new Map<HostId, readonly RecentDirectory[]>();
  let preferences = DEFAULT_PREFERENCES;
  let clipboard: PickerClipboard | null = null;
  return {
    lastDirectory: (place) => directories.get(keyOf(place)),
    rememberDirectory: (place, path) => {
      directories.set(keyOf(place), path);
    },
    recentDirectories: (hostId) => recentsByHost.get(hostId) ?? [],
    rememberRecent: (hostId, recent) => {
      const others = (recentsByHost.get(hostId) ?? []).filter((each) => each.path !== recent.path);
      recentsByHost.set(hostId, [recent, ...others].slice(0, RECENT_LIMIT));
    },
    preferences: () => preferences,
    updatePreferences: (change) => {
      preferences = { ...preferences, ...change };
    },
    clipboard: () => clipboard,
    setClipboard: (next) => {
      clipboard = next;
    },
  };
}
