// 这一版只记在内存里，刷新就没了：插件还没有自己的存储，等有了再持久化（需求 0035「已定的默认」）
import type { FsSort, HostId } from '@openatelier/sdk';
import type { PickerView } from './key-table.ts';

/** 全局一份、跟着人走的看法：图标、列表还是分栏，排序，显不显示隐藏文件。 */
export interface PickerPreferences {
  readonly view: PickerView;
  readonly order: FsSort;
  readonly shouldShowHidden: boolean;
}

/** 选择器记住的东西：每种用法（`rememberKey`）在每台电脑上停在哪个目录，以及全局的看法。 */
export interface PickerMemory {
  lastDirectory(place: {
    readonly hostId: HostId;
    readonly rememberKey: string;
  }): string | undefined;
  rememberDirectory(
    place: { readonly hostId: HostId; readonly rememberKey: string },
    path: string,
  ): void;
  preferences(): PickerPreferences;
  updatePreferences(change: Partial<PickerPreferences>): void;
}

// 照界面设计第 3 节：列表是默认的看法，按名称升序，不显示隐藏文件
const DEFAULT_PREFERENCES: PickerPreferences = {
  view: 'list',
  order: { by: 'name', dir: 'asc' },
  shouldShowHidden: false,
};

// hostId 和 rememberKey 都不含换行
function keyOf(place: { readonly hostId: HostId; readonly rememberKey: string }): string {
  return `${place.hostId}\n${place.rememberKey}`;
}

/** 建一份选择器的记忆；插件装上时建一份，这个插件开的每个选择器共用。 */
export function createPickerMemory(): PickerMemory {
  const directories = new Map<string, string>();
  let preferences = DEFAULT_PREFERENCES;
  return {
    lastDirectory: (place) => directories.get(keyOf(place)),
    rememberDirectory: (place, path) => {
      directories.set(keyOf(place), path);
    },
    preferences: () => preferences,
    updatePreferences: (change) => {
      preferences = { ...preferences, ...change };
    },
  };
}
