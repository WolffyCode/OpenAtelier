import { formatShortcut, type DisplayText, type KeyboardPlatform } from '@openatelier/sdk';
import type { SettingsSearchItem } from '../registry/settings-definitions.ts';

const PLACE_SEPARATOR = ' › ';
// 带一个捕获组的 split：没命中、命中、没命中……两段一轮
const SPLIT_CYCLE = 2;

// ⌘ 这些符号用键盘打不出来，搜快捷键时写英文的键名也认（需求 0052）
const MODIFIERS_BY_NAME: Readonly<Record<string, string>> = {
  cmd: 'Meta',
  command: 'Meta',
  meta: 'Meta',
  ctrl: 'Ctrl',
  control: 'Ctrl',
  opt: 'Alt',
  option: 'Alt',
  alt: 'Alt',
  shift: 'Shift',
};
const KEYS_BY_NAME: Readonly<Record<string, string>> = {
  enter: 'Enter',
  return: 'Enter',
  esc: 'Escape',
  escape: 'Escape',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Backspace',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
};
const FUNCTION_KEY_NAME = /^f\d{1,2}$/;

/** 整句是不是一个快捷键（`cmd w`、`shift+cmd+o`，先后不论）：是就写成界面上显示的字，不是就是 `undefined`。 */
export function shortcutInQuery(query: string, platform: KeyboardPlatform): string | undefined {
  const names = query
    .toLowerCase()
    .split(/[\s+]+/)
    .filter((name) => name !== '');
  const keyName = names.at(-1) ?? '';
  const modifiers = names.slice(0, -1).map((name) => MODIFIERS_BY_NAME[name]);
  const isKey = keyName.length === 1 || FUNCTION_KEY_NAME.test(keyName);
  const key = KEYS_BY_NAME[keyName] ?? (isKey ? keyName.toUpperCase() : undefined);
  const isShortcut = modifiers.length > 0 && !modifiers.includes(undefined) && key !== undefined;
  if (!isShortcut) {
    return undefined;
  }
  try {
    return formatShortcut([...new Set(modifiers), key].join('+'), platform);
  } catch {
    // 最后那个字不是键（`cmd 关`）：照普通的词搜
    return undefined;
  }
}

/** 搜索词按空格分开，不分大小写；全是空格时没有词；整句是一个快捷键时只有一个词，是它显示的字。 */
export function searchWordsOf(query: string, platform: KeyboardPlatform): readonly string[] {
  const shortcut = shortcutInQuery(query, platform);
  if (shortcut !== undefined) {
    return [shortcut.toLowerCase()];
  }
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
}

/**
 * 能搜的一块（需求 0270）：一页、一个子页或一节，点它的项开到 `targetId`（节开到它所在的页），提示交给 `entryId` 那一份内容。
 * `place` 是它上面几级的名字；`isPage` 的块自己的名字也能被搜到。
 */
export interface SearchUnit {
  readonly targetId: string;
  readonly entryId: string;
  readonly title: DisplayText;
  readonly place: readonly DisplayText[];
  readonly isPage: boolean;
  readonly items: readonly SettingsSearchItem[];
}

/** 搜到的一项：在哪一块、显示什么、点了去哪。 */
export interface SearchHit {
  readonly unit: SearchUnit;
  readonly item: SettingsSearchItem;
  readonly title: string;
  /** 在哪：页名，后面接页里的位置。 */
  readonly place: string;
  readonly detail: string;
  /** 不显示、只参与搜索的词。 */
  readonly keywords: string;
}

function hitsOf(unit: SearchUnit, textOf: (text: DisplayText) => string): SearchHit[] {
  const place = unit.place.map((text) => textOf(text));
  const own = textOf(unit.title);
  const pageHit = {
    unit,
    item: { title: unit.title, path: [] },
    title: own,
    place: place.join(PLACE_SEPARATOR),
    detail: '',
    keywords: '',
  };
  const itemPlace = unit.isPage ? [...place, own] : place;
  const itemHits = unit.items.map((item) => ({
    unit,
    item,
    title: textOf(item.title),
    place: [...itemPlace, ...(item.under === undefined ? [] : [textOf(item.under)])].join(
      PLACE_SEPARATOR,
    ),
    detail: item.detail === undefined ? '' : textOf(item.detail),
    keywords: (item.keywords ?? []).map((keyword) => textOf(keyword)).join(' '),
  }));
  return unit.isPage ? [pageHit, ...itemHits] : itemHits;
}

/**
 * 在各块里找每个词都对得上的项，按块的先后、提供方给的先后排；名字对上的排在只有位置、右边的字对上的前面。名字、右边的字、
 * 所在的位置都算；页、子页自己的名字也算。
 */
export function searchSettings(
  units: readonly SearchUnit[],
  words: readonly string[],
  textOf: (text: DisplayText) => string,
): readonly SearchHit[] {
  const isHit = (...texts: readonly string[]): boolean => {
    const haystack = texts.join('\n').toLowerCase();
    return words.every((word) => haystack.includes(word));
  };
  const hits = units
    .flatMap((unit) => hitsOf(unit, textOf))
    .filter((hit) => isHit(hit.title, hit.place, hit.detail, hit.keywords));
  const byTitle = hits.filter((hit) => isHit(hit.title));
  return [...byTitle, ...hits.filter((hit) => !byTitle.includes(hit))];
}

/** 把一段文字按命中的词切开，命中的那几段要标出来。 */
export function splitByWords(
  text: string,
  words: readonly string[],
): readonly { readonly text: string; readonly isMatch: boolean }[] {
  if (words.length === 0) {
    return [{ text, isMatch: false }];
  }
  const escaped = words.map((word) => word.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`));
  const pattern = new RegExp(`(${escaped.join('|')})`, 'gi');
  return text
    .split(pattern)
    .map((part, index) => ({ text: part, isMatch: index % SPLIT_CYCLE === 1 }))
    .filter((part) => part.text !== '');
}
