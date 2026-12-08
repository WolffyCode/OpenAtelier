import type { TabDisplay } from '@openatelier/client-core';
import { describe, expect, test } from 'vitest';
import { aliasFromInput, tabHoverText } from './tab-display.ts';

const display = (text: TabDisplay['title']): string => (typeof text === 'string' ? text : text.en);
const aliasHover = '{alias}（原名：{original}）';

describe('页签的别名（需求 0151）', () => {
  test('输入框里填完存什么：去掉前后空白；空的、跟原名一样的是 null', () => {
    expect(aliasFromInput('  周报 ', '整理本周进度')).toBe('周报');
    expect(aliasFromInput('', '整理本周进度')).toBeNull();
    expect(aliasFromInput('   ', '整理本周进度')).toBeNull();
    expect(aliasFromInput(' 整理本周进度 ', '整理本周进度')).toBeNull();
  });

  test('原名超过 60 个字、改完还是超长：截到 60 个字存下来，不交给命令去报错（需求 0151 审核）', () => {
    const longOriginal = '长'.repeat(80);
    expect(aliasFromInput(longOriginal.slice(0, 70), longOriginal)).toBe('长'.repeat(60));
    expect(aliasFromInput(longOriginal, longOriginal)).toBeNull();
  });

  test('悬停：改过名的写「别名（原名：…）」，没改过的就是名字', () => {
    const plain: TabDisplay = {
      title: '整理本周进度',
      originalTitle: '整理本周进度',
      alias: null,
      icon: 'sticky-note',
      isDirty: false,
    };
    expect(tabHoverText(plain, { display, aliasHover })).toBe('整理本周进度');
    expect(tabHoverText({ ...plain, title: '周报', alias: '周报' }, { display, aliasHover })).toBe(
      '周报（原名：整理本周进度）',
    );
  });
});
