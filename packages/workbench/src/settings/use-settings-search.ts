import type {
  SettingsDestination,
  SettingsSearchItem,
  SettingsTabDefinition,
} from '@openatelier/sdk';
import { useDisplayText, useKeyboardSettings } from '@openatelier/ui';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { useSettingsTabs } from './settings-hooks.ts';
import type { SettingsSearch } from './settings-nav.tsx';
import { searchSettings, searchWordsOf, type SearchHit } from './settings-search.ts';
import { useSettingsRuntime } from './settings-runtime.ts';

/** 搜索框里打着的字、搜到的东西、键盘挑中了哪一项。 */
export interface SettingsSearchSession extends SettingsSearch {
  readonly words: readonly string[];
  readonly hits: readonly SearchHit[];
  readonly pickedIndex: number;
  /** 跳到搜到的一项，搜索清空。 */
  readonly go: (hit: SearchHit) => void;
  /** 搜索时 ↑↓ 挑、↩ 跳过去；没在搜时不管。 */
  readonly handleKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/** 搜到的东西，按当前语言显示；页签、搜索词变了就重新搜。 */
function useSearchHits(words: readonly string[]): readonly SearchHit[] {
  const runtime = useSettingsRuntime();
  const textOf = useDisplayText();
  const systemTabs = useSettingsTabs('system');
  const componentTabs = useSettingsTabs('component');
  return useMemo(() => {
    // 提供方的 search 出错只少它那几项
    const itemsOf = (tab: SettingsTabDefinition): readonly SettingsSearchItem[] => {
      try {
        return tab.search?.() ?? [];
      } catch (error) {
        runtime.reportError(`设置页签 ${tab.id} 的 search 出错了`, error);
        return [];
      }
    };
    return words.length === 0
      ? []
      : searchSettings([...systemTabs, ...componentTabs], words, { textOf, itemsOf });
  }, [runtime, systemTabs, componentTabs, words, textOf]);
}

/** 搜索设置；`openTab` 打开一个页签、再走到里面的某一处。 */
export function useSettingsSearch(
  openTab: (tabId: string, destination: SettingsDestination) => void,
): SettingsSearchSession {
  const [query, setQueryText] = useState('');
  const [pickedIndex, setPickedIndex] = useState(0);
  const { platform } = useKeyboardSettings();
  const words = useMemo(() => searchWordsOf(query, platform), [query, platform]);
  const isSearching = words.length > 0;
  const hits = useSearchHits(words);
  const hitCounts = useMemo(() => {
    const counts = new Map<string, number>();
    hits.forEach(({ tab }) => counts.set(tab.id, (counts.get(tab.id) ?? 0) + 1));
    return counts;
  }, [hits]);
  const setQuery = (next: string): void => {
    setQueryText(next);
    setPickedIndex(0);
  };
  const go = ({ tab, item }: SearchHit): void => {
    setQuery('');
    openTab(tab.id, { path: item.path, hints: item.hints });
  };
  const movePick = (step: number): void => {
    setPickedIndex(Math.min(Math.max(pickedIndex + step, 0), Math.max(hits.length - 1, 0)));
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // 输入法正在组字时的 ↩、↑↓ 是挑候选字
    if (!isSearching || event.nativeEvent.isComposing) {
      return;
    }
    const picked = hits[pickedIndex];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      movePick(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' && picked !== undefined) {
      event.preventDefault();
      go(picked);
    }
  };
  return { query, words, isSearching, hits, hitCounts, pickedIndex, setQuery, go, handleKeyDown };
}
