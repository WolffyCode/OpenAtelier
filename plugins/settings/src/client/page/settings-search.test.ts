import { resolveText } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import type { SettingsSearchItem } from '../registry/settings-definitions.ts';
import { searchSettings, searchWordsOf, splitByWords, type SearchUnit } from './settings-search.ts';

function unit(id: string, title: string, items: readonly SettingsSearchItem[] = []): SearchUnit {
  return {
    targetId: id,
    entryId: id,
    title: { 'zh-CN': title, en: id },
    place: [],
    isPage: true,
    items,
  };
}

const general = unit('openatelier.settings/general', '通用', [{ title: '版本', path: [] }]);
const keys = unit('openatelier.settings/shortcuts', '快捷键', [
  { title: '关页签', under: '外壳', detail: '⌘W', path: [] },
  { title: '搜索', under: 'agent对话树', detail: '⌘F', path: [] },
  { title: '搜索', under: '文件选择器', detail: '⌘F', path: [] },
]);
// 插进「通用」的一节：节自己的名字不算，项的位置写它所在的页
const canvasSection: SearchUnit = {
  targetId: 'openatelier.settings/general',
  entryId: 'openatelier.canvas/open-display',
  title: '打开时先看哪张画布',
  place: ['通用'],
  isPage: false,
  items: [{ title: '打开时显示', path: [], hints: { search: 'open' } }],
};

function titlesFor(query: string, units: readonly SearchUnit[] = [general, keys]): string[] {
  const hits = searchSettings(units, searchWordsOf(query, 'mac'), (text) =>
    resolveText(text, 'zh-CN'),
  );
  return hits.map((hit) => [hit.place, hit.title].filter((part) => part !== '').join('|'));
}

describe('搜索设置（需求 0048、0270）', () => {
  test('按名字、右边的字、位置搜，不分大小写', () => {
    expect(titlesFor('关页签')).toEqual(['快捷键 › 外壳|关页签']);
    expect(titlesFor('⌘w')).toEqual(['快捷键 › 外壳|关页签']);
    expect(titlesFor('agent对话树')).toEqual(['快捷键 › agent对话树|搜索']);
  });

  test('几个词要都对得上，可以落在不同的地方', () => {
    expect(titlesFor('  搜索   选择器 ')).toEqual(['快捷键 › 文件选择器|搜索']);
    expect(titlesFor('搜索 外壳')).toEqual([]);
  });

  test('搜页签名：页签自己排第一，后面是它里面的', () => {
    expect(titlesFor('快捷键')).toEqual([
      '快捷键',
      '快捷键 › 外壳|关页签',
      '快捷键 › agent对话树|搜索',
      '快捷键 › 文件选择器|搜索',
    ]);
  });

  test('名字对上的排在只有位置对上的前面', () => {
    expect(titlesFor('搜索 快捷键')).toEqual([
      '快捷键 › agent对话树|搜索',
      '快捷键 › 文件选择器|搜索',
    ]);
    const page = unit('tester.a/page', '搜索设置');
    expect(titlesFor('搜索', [keys, page])).toEqual([
      '快捷键 › agent对话树|搜索',
      '快捷键 › 文件选择器|搜索',
      '搜索设置',
    ]);
  });

  test('清单里的 keywords 不显示、只参与搜索', () => {
    const notes = unit('tester.notes/page', '笔记', [
      { title: '字号', keywords: ['大小'], path: [] },
    ]);
    expect(titlesFor('大小', [notes])).toEqual(['笔记|字号']);
  });

  test('一节：自己的名字搜不到，项的位置写它所在的页', () => {
    expect(titlesFor('画布', [general, canvasSection])).toEqual([]);
    expect(titlesFor('打开时', [general, canvasSection])).toEqual(['通用|打开时显示']);
  });

  test('全是空格时没有词', () => {
    expect(searchWordsOf('   ', 'mac')).toEqual([]);
  });

  test.each(['cmd w', 'Command+W', 'cmd + w', '⌘W'])('⌘ 打不出来，写「%s」也搜得到', (query) => {
    expect(titlesFor(query)).toEqual(['快捷键 › 外壳|关页签']);
  });

  test('写键名：先后不论，照当前系统显示的字搜；不是一个快捷键的照普通的词搜', () => {
    expect(searchWordsOf('cmd shift o', 'mac')).toEqual(['⇧⌘o']);
    expect(searchWordsOf('shift+cmd+o', 'mac')).toEqual(['⇧⌘o']);
    expect(searchWordsOf('opt return', 'mac')).toEqual(['⌥↩']);
    expect(searchWordsOf('shift f10', 'mac')).toEqual(['⇧f10']);
    expect(searchWordsOf('shift ctrl o', 'other')).toEqual(['ctrl+shift+o']);
    expect(searchWordsOf('shift', 'mac')).toEqual(['shift']);
    expect(searchWordsOf('cmd 关', 'mac')).toEqual(['cmd', '关']);
    expect(searchWordsOf('next card', 'mac')).toEqual(['next', 'card']);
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
