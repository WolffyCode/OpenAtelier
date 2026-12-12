// 目录树里的键。声明成快捷键的（TREE_SHORTCUT_KEYS）由外壳的按键分发先找，用户能改；在行之间走、展开收起是列表本身的
// 操作方式，由视图自己认，不进快捷键模型

/**
 * 焦点在树里时视图自己认的键（`KeyboardEvent.key`）。↩ 改名也在这里：声明成卡片的快捷键的话，焦点在卡里的按钮上时
 * ↩ 也会被它截走（需求 0079）
 */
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
  rename: 'Enter',
  clearCut: 'Escape',
} as const;

/**
 * 目录树声明的快捷键的默认键（需求 0074、0078、0079、0083）：打开文件夹、在目录树里搜、新建、移到废纸篓、在访达中显示、
 * 拷贝路径、拷贝剪切粘贴、撤销、打开键盘停着的那一行（空格在 ROW_KEYS 里）、在新卡片中打开。
 */
export const TREE_SHORTCUT_KEYS = {
  openFolder: ['Mod+O'],
  search: ['Mod+F'],
  newFile: ['Alt+Mod+N'],
  newFolder: ['Shift+Mod+N'],
  trash: ['Mod+Backspace'],
  reveal: ['Alt+Mod+R'],
  copyPath: ['Alt+Mod+C'],
  copyRelativePath: ['Alt+Shift+Mod+C'],
  copy: ['Mod+C'],
  cut: ['Mod+X'],
  paste: ['Mod+V'],
  pasteMove: ['Alt+Mod+V'],
  undo: ['Mod+Z'],
  open: ['Mod+ArrowDown'],
  openInNewCard: ['Shift+Enter'],
} as const;

/** 光标在搜索框里时认的键（需求 0078）：在结果里走、打开、退出。 */
export const SEARCH_BOX_KEYS = {
  previous: 'ArrowUp',
  next: 'ArrowDown',
  open: 'Enter',
  close: 'Escape',
} as const;

/** 打字定位：隔了这么久（毫秒）不打字，再打就从头算（照访达和 VS Code）。 */
export const TYPE_TO_FIND_RESET_MS = 1200;

/** 光标在名字框里时认的键（需求 0079）：↩ 定下，Esc 不要了；别的键只管打字。 */
export const NAME_BOX_KEYS = {
  commit: 'Enter',
  cancel: 'Escape',
} as const;
