import {
  formatShortcut,
  type DisplayText,
  type KeyboardPlatform,
  type SettingsSearchItem,
  type SettingsTabDefinition,
} from '@openatelier/sdk';

/** 搜到的一项：在哪个页签、显示什么、点了去哪。 */
export interface SearchHit {
  readonly tab: SettingsTabDefinition;
  readonly item: SettingsSearchItem;
  readonly title: string;
  /** 在哪：页签名，后面接页签里的位置；命中的是页签自己时是空的。 */
  readonly place: string;
  readonly detail: string;
}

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
function shortcutInQuery(query: string, platform: KeyboardPlatform): string | undefined {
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
 * 在各个页签里找每个词都对得上的项，按页签的先后、提供方给的先后排。名字、右边的字、所在的位置（含页签名）都算；
 * 页签自己只看页签名，排在它那些项的前面。
 */
export function searchSettings(
  tabs: readonly SettingsTabDefinition[],
  words: readonly string[],
  context: {
    readonly textOf: (text: DisplayText) => string;
    readonly itemsOf: (tab: SettingsTabDefinition) => readonly SettingsSearchItem[];
  },
): readonly SearchHit[] {
  const { textOf, itemsOf } = context;
  const isHit = (...texts: readonly string[]): boolean => {
    const haystack = texts.join('\n').toLowerCase();
    return words.every((word) => haystack.includes(word));
  };
  return tabs.flatMap((tab) => {
    const tabTitle = textOf(tab.title);
    const tabHit = {
      tab,
      item: { title: tab.title, path: [] },
      title: tabTitle,
      place: '',
      detail: '',
    };
    const itemHits = itemsOf(tab).map((item) => {
      const under = item.under === undefined ? [] : [textOf(item.under)];
      return {
        tab,
        item,
        title: textOf(item.title),
        place: [tabTitle, ...under].join(PLACE_SEPARATOR),
        detail: item.detail === undefined ? '' : textOf(item.detail),
      };
    });
    return [tabHit, ...itemHits].filter((hit) => isHit(hit.title, hit.place, hit.detail));
  });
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
