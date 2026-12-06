import {
  type DisplayText,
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

/** 搜索词按空格分开，不分大小写；全是空格时没有词。 */
export function searchWordsOf(query: string): readonly string[] {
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
