import { useDisplayText, useKeyboardSettings } from '@openatelier/ui';
import { useMemo, useState, type KeyboardEvent } from 'react';
import type { SettingsEntry, SettingsSearchItem } from '../registry/settings-definitions.ts';
import type { SettingsRegistry } from '../registry/settings-registry.ts';
import { useRegistryRevision } from './settings-hooks.ts';
import {
  searchSettings,
  searchWordsOf,
  type SearchHit,
  type SearchUnit,
} from './settings-search.ts';
import { useSettingsRuntime } from './settings-runtime.ts';

/** 搜索的现状：左栏、目录条、结果都看它。 */
export interface SettingsSearch {
  readonly query: string;
  readonly isSearching: boolean;
  /** 每一页、子页命中几项；不在里面的是 0。 */
  readonly hitCounts: ReadonlyMap<string, number>;
  readonly setQuery: (query: string) => void;
}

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

// 一项上面几级：节、子页往上找到页
function aboveOf(registry: SettingsRegistry, entry: SettingsEntry): SettingsEntry[] {
  const { place } = entry;
  if (place.kind === 'page') {
    return [];
  }
  const parent = registry.get(place.kind === 'subpage' ? place.parent : place.page);
  return parent === undefined ? [] : [...aboveOf(registry, parent), parent];
}

/** 登记表里能搜的块：页、子页（名字也能搜）、节（开到它所在的页）。 */
function unitsOf(
  registry: SettingsRegistry,
  itemsOf: (entry: SettingsEntry) => readonly SettingsSearchItem[],
): SearchUnit[] {
  return registry.all().map((entry) => {
    const above = aboveOf(registry, entry);
    const isPage = entry.place.kind !== 'section';
    return {
      targetId: isPage ? entry.id : (above.at(-1)?.id ?? entry.id),
      entryId: entry.id,
      title: entry.title,
      place: above.map(({ title }) => title),
      isPage,
      items: itemsOf(entry),
    };
  });
}

/**
 * 搜到的东西，按当前语言显示；登记表、搜索词变了就重新搜。设置自己的项每次现取，插件的项在清单里静态写着，不叫醒插件
 * （需求 0270）。
 */
function useSearchHits(words: readonly string[]): readonly SearchHit[] {
  const { registry, facades } = useSettingsRuntime();
  const { reportError } = facades.notifications;
  const textOf = useDisplayText();
  const revision = useRegistryRevision();
  return useMemo(() => {
    // revision 只用来在登记表变了时重算
    if (words.length === 0 || revision < 0) {
      return [];
    }
    // 提供方的 search 出错只少它那几项
    const itemsOf = (entry: SettingsEntry): readonly SettingsSearchItem[] => {
      try {
        return entry.search();
      } catch (error) {
        reportError(`设置的 ${entry.id} 的 search 出错了`, error);
        return [];
      }
    };
    return searchSettings(unitsOf(registry, itemsOf), words, textOf);
  }, [registry, reportError, revision, words, textOf]);
}

function hitCountsOf(registry: SettingsRegistry, hits: readonly SearchHit[]): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (id: string): void => {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  };
  for (const { unit } of hits) {
    const pageId = registry.pageOf(unit.targetId)?.id ?? unit.targetId;
    add(pageId);
    if (pageId !== unit.targetId) {
      add(unit.targetId);
    }
  }
  return counts;
}

/** 搜索设置：点结果开到那一页，照路一层层开下去，提示交给那一节。 */
export function useSettingsSearch(): SettingsSearchSession {
  const { page, registry, facades } = useSettingsRuntime();
  const [query, setQueryText] = useState('');
  const [pickedIndex, setPickedIndex] = useState(0);
  const { platform } = useKeyboardSettings();
  const words = useMemo(() => searchWordsOf(query, platform), [query, platform]);
  const isSearching = words.length > 0;
  const hits = useSearchHits(words);
  const hitCounts = useMemo(() => hitCountsOf(registry, hits), [registry, hits]);
  const setQuery = (next: string): void => {
    setQueryText(next);
    setPickedIndex(0);
  };
  const go = ({ unit, item }: SearchHit): void => {
    setQuery('');
    const destination = { path: item.path, hints: item.hints, entryId: unit.entryId };
    page.open(unit.targetId, destination).catch(facades.notifications.reportFailure);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // 输入法正在组字时的 ↩、↑↓ 是挑候选字
    if (!isSearching || event.nativeEvent.isComposing) {
      return;
    }
    const picked = hits[pickedIndex];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setPickedIndex(Math.min(Math.max(pickedIndex + step, 0), Math.max(hits.length - 1, 0)));
    } else if (event.key === 'Enter' && picked !== undefined) {
      event.preventDefault();
      go(picked);
    }
  };
  return { query, words, isSearching, hits, hitCounts, pickedIndex, setQuery, go, handleKeyDown };
}
