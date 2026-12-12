import type { CanvasSummary } from '@openatelier/client-core';

/**
 * 新建画布、换图标时可选的图标：甲图标的画布图标库 16 个（需求 0272，图标规范第 8 节），按面板里的排列顺序，每行 8 个。
 * 新画布默认图标从第一个挑起，所以前面放最常用的。旧画布存的图标不在这里面时照样存着，画成默认图标。
 */
export const CANVAS_ICONS = [
  'code',
  'bot',
  'database',
  'book',
  'folder',
  'terminal',
  'house',
  'braces',
  'bug',
  'flask',
  'package',
  'git-branch',
  'rocket',
  'server',
  'cloud',
  'layers',
] as const;

/** 新画布默认选的图标：第一个还没被别的画布用过的；都用过了就用第一个。 */
export function unusedCanvasIcon(canvases: readonly CanvasSummary[]): string {
  const usedIcons = new Set(canvases.map((canvas) => canvas.icon));
  const firstUnused = CANVAS_ICONS.find((icon) => !usedIcons.has(icon));
  return firstUnused ?? CANVAS_ICONS[0];
}
