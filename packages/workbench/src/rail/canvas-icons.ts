import type { CanvasSummary } from '@openatelier/client-core';

/** 新建画布、换图标时可选的图标，按面板里的排列顺序。 */
export const CANVAS_ICONS = [
  'layout-dashboard',
  'square-dashed',
  'code',
  'bug',
  'flask-conical',
  'book-open',
  'rocket',
  'palette',
  'star',
  'globe',
  'database',
  'git-branch',
  'square-terminal',
  'messages-square',
  'folder',
] as const;

/** 新画布默认选的图标：第一个还没被别的画布用过的；都用过了就用第一个。 */
export function unusedCanvasIcon(canvases: readonly CanvasSummary[]): string {
  const usedIcons = new Set(canvases.map((canvas) => canvas.icon));
  const firstUnused = CANVAS_ICONS.find((icon) => !usedIcons.has(icon));
  return firstUnused ?? CANVAS_ICONS[0];
}
