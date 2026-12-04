import type { CanvasSummary } from '@openatelier/client-core';

/**
 * 新建画布、换图标时可选的图标，按面板里的排列顺序：每行 8 个，一行一类。
 * 新画布默认图标从第一行挑起，所以第一行放最常用的。
 */
export const CANVAS_ICONS = [
  // 常用
  'layout-dashboard',
  'code',
  'bot',
  'database',
  'book-open',
  'folder',
  'square-terminal',
  'house',
  // 代码
  'braces',
  'file-code',
  'bug',
  'flask-conical',
  'package',
  'puzzle',
  'blocks',
  'search',
  // git 和运行
  'git-branch',
  'git-commit-horizontal',
  'git-merge',
  'git-pull-request',
  'git-fork',
  'play',
  'rocket',
  'server',
  // 部署和数据
  'cloud',
  'container',
  'cpu',
  'workflow',
  'layers',
  'network',
  'table',
  'chart-line',
  // AI 和文档
  'sparkles',
  'messages-square',
  'file-text',
  'notebook-pen',
  'list-todo',
  'kanban',
  'calendar',
  'lightbulb',
  // 其他
  'folder-open',
  'star',
  'bookmark',
  'palette',
  'globe',
  'monitor',
  'smartphone',
  'wrench',
] as const;

/** 新画布默认选的图标：第一个还没被别的画布用过的；都用过了就用第一个。 */
export function unusedCanvasIcon(canvases: readonly CanvasSummary[]): string {
  const usedIcons = new Set(canvases.map((canvas) => canvas.icon));
  const firstUnused = CANVAS_ICONS.find((icon) => !usedIcons.has(icon));
  return firstUnused ?? CANVAS_ICONS[0];
}
