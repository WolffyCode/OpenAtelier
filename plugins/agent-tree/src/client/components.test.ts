import { AGENT_SCENE, GRID_ROWS, resolveText } from '@openatelier/sdk';
import { hasIcon } from '@openatelier/ui';
import { describe, expect, test } from 'vitest';
import { treeMessages } from '../../i18n/tree-messages.ts';
import manifest from '../../plugin.json' with { type: 'json' };
import { cardTypes, components } from './components.ts';

// 层级列表：一眼是「树、目录」，跟 agent对话框的机器人、目录树的文件夹分得开（主人 2026-12-08 选的）
const TREE_ICON = 'list-tree';

describe('agent对话树打开对话', () => {
  test('声明会打开核心定义的「对话」场景，出厂默认进同一张固定住的卡', () => {
    const [tree] = components;
    expect(tree?.opens).toEqual({
      [AGENT_SCENE]: { target: 'bound', title: treeMessages.ref('openConversationScene') },
    });
  });

  test('联动设置、画布连线里这一项叫「点开对话」，英文 Open conversation（需求 0152）', () => {
    const title = treeMessages.ref('openConversationScene');
    expect(resolveText(title, 'zh-CN')).toBe('点开对话');
    expect(resolveText(title, 'en')).toBe('Open conversation');
  });
});

describe('agent对话树的图标', () => {
  test('插件清单、宫格里的卡片类型、页签都用层级列表 list-tree，图标表里有它', () => {
    const [tree] = components;
    const [cardType] = cardTypes;
    expect(manifest.icon).toBe(TREE_ICON);
    expect(cardType?.icon).toBe(TREE_ICON);
    expect(tree?.tab.icon(null)).toBe(TREE_ICON);
    expect(hasIcon(TREE_ICON)).toBe(true);
  });
});

describe('agent对话树新开多大', () => {
  test('宫格里选进来、打开请求新开都占满画布高，宽 8 列跟空白卡一样（需求 0132）', () => {
    const [cardType] = cardTypes;
    expect(cardType?.defaultSize).toEqual({ w: 8, h: GRID_ROWS });
  });
});
