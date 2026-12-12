import { defineShellCommands, type ShellCommandSpec } from '@openatelier/sdk';

/** ⌘1…⌘8 切到第几张画布：照浏览器切第几个标签，一张一条，用户能各自改键（需求 0198）。 */
function canvasAtPosition(position: string): ShellCommandSpec {
  return {
    title: { 'zh-CN': `切到第 ${position} 张画布`, en: `Switch to canvas ${position}` },
    layer: 'global',
    keys: [`Meta+${position}`],
  };
}

/**
 * 画布的外壳命令（需求 0025、0189、0191、0198，0264 按主人拆出来）：名字 → 显示名、属于哪层、默认键。键位照 iTerm2、Ghostty
 * （⌘D 向右分屏、⇧⌘D 向下、⇧⌘↩ 放大当前分屏、⌘] ⌘[ 切分屏、⌘T 新标签、⌘W 关），⇧⌘T 重开、⌃Tab ⌃⇧Tab 切标签、⌘1…⌘9
 * 切第几个照浏览器（画布对应浏览器的标签），⌘= ⌘- ⌘0 画布缩放照系统和浏览器。只写 Mac 的键位：Windows 的键位以后再定，
 * 免得 Ctrl+D 撞上终端。整窗面板（设置）盖着画布时这些键不做事。
 */
export const CANVAS_COMMANDS = defineShellCommands({
  newCardRight: {
    title: { 'zh-CN': '在右边插一张卡', en: 'Insert a card to the right' },
    layer: 'global',
    keys: ['Meta+D'],
  },
  newCardBelow: {
    title: { 'zh-CN': '在下面插一张卡', en: 'Insert a card below' },
    layer: 'global',
    keys: ['Meta+Shift+D'],
  },
  nextCard: {
    title: { 'zh-CN': '下一张卡', en: 'Next card' },
    layer: 'global',
    keys: ['Meta+]'],
  },
  previousCard: {
    title: { 'zh-CN': '上一张卡', en: 'Previous card' },
    layer: 'global',
    keys: ['Meta+['],
  },
  toggleMaximize: {
    title: { 'zh-CN': '放大或还原当前卡', en: 'Maximize or restore the current card' },
    layer: 'card',
    keys: ['Meta+Shift+Enter'],
  },
  newTab: {
    title: { 'zh-CN': '新页签', en: 'New tab' },
    layer: 'card',
    keys: ['Meta+T'],
  },
  closeTab: {
    title: { 'zh-CN': '关页签', en: 'Close tab' },
    layer: 'card',
    keys: ['Meta+W'],
  },
  closeCard: {
    title: { 'zh-CN': '关掉整张卡', en: 'Close the whole card' },
    layer: 'card',
    keys: ['Meta+Shift+W'],
  },
  reopenClosed: {
    title: { 'zh-CN': '重新打开刚关的页签或卡', en: 'Reopen the last closed tab or card' },
    layer: 'global',
    keys: ['Meta+Shift+T'],
  },
  // 带着 ⌃，光标在文字框里也能切（需求 0198）
  nextTab: {
    title: { 'zh-CN': '下一个页签', en: 'Next tab' },
    layer: 'card',
    keys: ['Ctrl+Tab'],
  },
  previousTab: {
    title: { 'zh-CN': '上一个页签', en: 'Previous tab' },
    layer: 'card',
    keys: ['Ctrl+Shift+Tab'],
  },
  switchToCanvas1: canvasAtPosition('1'),
  switchToCanvas2: canvasAtPosition('2'),
  switchToCanvas3: canvasAtPosition('3'),
  switchToCanvas4: canvasAtPosition('4'),
  switchToCanvas5: canvasAtPosition('5'),
  switchToCanvas6: canvasAtPosition('6'),
  switchToCanvas7: canvasAtPosition('7'),
  switchToCanvas8: canvasAtPosition('8'),
  // ⌘9 照浏览器：不管有几张，都是最后一张
  switchToLastCanvas: {
    title: { 'zh-CN': '切到最后一张画布', en: 'Switch to the last canvas' },
    layer: 'global',
    keys: ['Meta+9'],
  },
  // 画布缩放（需求 0189）：照系统和浏览器的放大、缩小、实际大小；⌘+ 要按住 Shift 才打得出，两种都认
  zoomIn: {
    title: { 'zh-CN': '画布放大一档', en: 'Zoom the canvas in' },
    layer: 'global',
    keys: ['Meta+=', 'Meta+Shift+='],
    appMenu: 'zoomIn',
  },
  zoomOut: {
    title: { 'zh-CN': '画布缩小一档', en: 'Zoom the canvas out' },
    layer: 'global',
    keys: ['Meta+-'],
    appMenu: 'zoomOut',
  },
  zoomReset: {
    title: { 'zh-CN': '画布回到 100%', en: 'Reset the canvas to 100%' },
    layer: 'global',
    keys: ['Meta+0'],
    appMenu: 'zoomReset',
  },
  // 找卡（需求 0191）：⇧1 ⇧2 照 tldraw、Figma，加上 ⌘ 是因为焦点多在文字框里，⇧1 会打出「!」
  showAllCards: {
    title: { 'zh-CN': '看全部卡片', en: 'Show all cards' },
    layer: 'global',
    keys: ['Meta+Shift+1'],
  },
  frameCard: {
    title: { 'zh-CN': '对准当前卡', en: 'Frame the current card' },
    layer: 'card',
    keys: ['Meta+Shift+2'],
  },
  findCards: {
    title: { 'zh-CN': '找卡片', en: 'Find cards' },
    layer: 'global',
    keys: ['Meta+E'],
  },
});

/** 画布的一条外壳命令的名字。 */
export type CanvasCommand = keyof typeof CANVAS_COMMANDS;
