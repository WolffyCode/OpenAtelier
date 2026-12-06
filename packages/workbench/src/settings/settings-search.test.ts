import { defineSettingsTab, resolveText, type SettingsSearchItem } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { searchSettings, searchWordsOf, splitByWords } from './settings-search.ts';

function tab(id: string, title: string, items: readonly SettingsSearchItem[] = []) {
  return defineSettingsTab({
    id,
    title: { 'zh-CN': title, en: id },
    icon: 'settings',
    color: 'teal',
    columns: [{ width: 'form', components: ['openatelier.test/form'] }],
    search: () => items,
  });
}

const general = tab('openatelier.settings/general', '通用', [{ title: '版本', path: [] }]);
const keys = tab('openatelier.settings/shortcuts', '快捷键', [
  { title: '关页签', under: '外壳', detail: '⌘W', path: [] },
  { title: '搜索', under: '对话树', detail: '⌘F', path: [] },
  { title: '搜索', under: '文件选择器', detail: '⌘F', path: [] },
]);

function titlesFor(query: string): string[] {
  const hits = searchSettings([general, keys], searchWordsOf(query), {
    textOf: (text) => resolveText(text, 'zh-CN'),
    itemsOf: (each) => each.search?.() ?? [],
  });
  return hits.map((hit) => [hit.place, hit.title].filter((part) => part !== '').join('|'));
}

describe('搜索设置（需求 0048）', () => {
  test('按名字、右边的字、位置搜，不分大小写', () => {
    expect(titlesFor('关页签')).toEqual(['快捷键 › 外壳|关页签']);
    expect(titlesFor('⌘w')).toEqual(['快捷键 › 外壳|关页签']);
    expect(titlesFor('对话树')).toEqual(['快捷键 › 对话树|搜索']);
  });

  test('几个词要都对得上，可以落在不同的地方', () => {
    expect(titlesFor('  搜索   选择器 ')).toEqual(['快捷键 › 文件选择器|搜索']);
    expect(titlesFor('搜索 外壳')).toEqual([]);
  });

  test('搜页签名：页签自己排第一，后面是它里面的', () => {
    expect(titlesFor('快捷键')).toEqual([
      '快捷键',
      '快捷键 › 外壳|关页签',
      '快捷键 › 对话树|搜索',
      '快捷键 › 文件选择器|搜索',
    ]);
  });

  test('全是空格时没有词', () => {
    expect(searchWordsOf('   ')).toEqual([]);
  });

  test('命中的几段切出来好标亮；词里有正则的符号也照字面认', () => {
    expect(splitByWords('关页签 Close Tab', ['tab', '页'])).toEqual([
      { text: '关', isMatch: false },
      { text: '页', isMatch: true },
      { text: '签 Close ', isMatch: false },
      { text: 'Tab', isMatch: true },
    ]);
    expect(splitByWords('⇧⌘.', ['.'])).toEqual([
      { text: '⇧⌘', isMatch: false },
      { text: '.', isMatch: true },
    ]);
    expect(splitByWords('版本', [])).toEqual([{ text: '版本', isMatch: false }]);
  });
});
