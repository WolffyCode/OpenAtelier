import { describe, expect, test } from 'vitest';
import { canvasListModel } from './canvas-list-model.ts';
import { canvasModel } from './canvas-model.ts';

// 跟 testkit 的 commandRisksOf 是同一件事；testkit 依赖 client-core，这里导入不了它，所以公共层留这一份（插件一律用 testkit 的）
function risksOf(commands: Record<string, { readonly risk: string }>): Record<string, string> {
  return Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.risk]));
}

// 风险按「对应用里的东西（卡片和页签、文件、配置、对话）有什么影响」定，只读窗口只按它拦：只动怎么看的（切页签、
// 切画布、挪镜头、置顶、临时放大、按存储重读画布列表）是 read，改布局、开关卡和页签、改规则的是 safe。
// 每个模型的每条命令都列在表里，新加的命令没归类就红
const EXPECTED_RISKS = [
  {
    name: '画布',
    commands: canvasModel.commands,
    risks: {
      createCard: 'safe',
      moveCard: 'safe',
      moveCards: 'safe',
      raiseCard: 'read',
      closeCard: 'safe',
      maximizeCard: 'read',
      mergeCards: 'safe',
      addTab: 'safe',
      fillBlankTab: 'safe',
      closeTab: 'safe',
      closeOtherTabs: 'safe',
      reopenClosed: 'safe',
      activateTab: 'read',
      focusTab: 'read',
      moveTab: 'safe',
      renameTab: 'safe',
      setJumpRules: 'safe',
      openFromTab: 'safe',
      setCamera: 'read',
    },
  },
  {
    name: '画布列表',
    commands: canvasListModel.commands,
    risks: {
      createCanvas: 'safe',
      renameCanvas: 'safe',
      setCanvasIcon: 'safe',
      moveCanvas: 'safe',
      deleteCanvas: 'destructive',
      restoreCanvas: 'safe',
      activateCanvas: 'read',
      loadCanvases: 'read',
    },
  },
] as const;

describe('画布和画布列表的命令风险（需求 0122）', () => {
  test.each(EXPECTED_RISKS)(
    '$name：每条命令的风险——只动怎么看的 read，改布局和开关卡、页签的 safe',
    ({ commands, risks }) => {
      expect(risksOf(commands)).toEqual(risks);
    },
  );
});
