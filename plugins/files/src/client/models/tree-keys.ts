// 目录树里的键。声明成快捷键的（TREE_SHORTCUT_KEYS）由外壳的按键分发先找，用户能改；在行之间走、展开收起是列表本身的
// 操作方式，由视图自己认，不进快捷键模型

/** 焦点在树里时视图自己认的键（`KeyboardEvent.key`）。 */
export const ROW_KEYS = {
  previous: 'ArrowUp',
  next: 'ArrowDown',
  pageUp: 'PageUp',
  pageDown: 'PageDown',
  first: 'Home',
  last: 'End',
  expand: 'ArrowRight',
  collapse: 'ArrowLeft',
  open: ' ',
} as const;

/** 目录树声明的快捷键的默认键（需求 0074）：打开文件夹、打开键盘停着的那一行（空格在 ROW_KEYS 里）、在新卡片中打开。 */
export const TREE_SHORTCUT_KEYS = {
  openFolder: ['Mod+O'],
  open: ['Mod+ArrowDown'],
  openInNewCard: ['Shift+Enter'],
} as const;
