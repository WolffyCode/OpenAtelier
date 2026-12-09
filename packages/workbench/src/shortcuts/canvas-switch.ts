import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { ShellShortcut } from '@openatelier/sdk';

// ⌘1…⌘8 按画布列表里的先后：排第几个就是第几张
const CANVAS_AT_POSITION = [
  'switchToCanvas1',
  'switchToCanvas2',
  'switchToCanvas3',
  'switchToCanvas4',
  'switchToCanvas5',
  'switchToCanvas6',
  'switchToCanvas7',
  'switchToCanvas8',
] as const satisfies readonly ShellShortcut[];

/** 切画布的那几条外壳快捷键：⌘1…⌘8 第几张、⌘9 最后一张（需求 0198）。 */
export type CanvasSwitchShortcut = (typeof CANVAS_AT_POSITION)[number] | 'switchToLastCanvas';

/** 切画布的快捷键，按 ⌘1…⌘9 的先后。 */
export const CANVAS_SWITCH_SHORTCUTS: readonly CanvasSwitchShortcut[] = [
  ...CANVAS_AT_POSITION,
  'switchToLastCanvas',
];

/** 这条外壳快捷键是不是切画布的。 */
export function isCanvasSwitch(shortcut: ShellShortcut): shortcut is CanvasSwitchShortcut {
  return CANVAS_SWITCH_SHORTCUTS.some((each) => each === shortcut);
}

function targetIndexOf(shortcut: CanvasSwitchShortcut, canvasCount: number): number {
  if (shortcut === 'switchToLastCanvas') {
    return canvasCount - 1;
  }
  return CANVAS_AT_POSITION.indexOf(shortcut);
}

/**
 * ⌘1…⌘9 切画布（需求 0198）：没有那一张、已经在那一张都不做事。只在画布那几层：设置开着时设置页把画布的键截下、不做事，
 * 不切画布。
 */
export async function switchCanvas(
  runtime: WorkbenchRuntime,
  shortcut: CanvasSwitchShortcut,
): Promise<void> {
  const { canvases, activeCanvasId } = runtime.canvasList.getState();
  const target = canvases[targetIndexOf(shortcut, canvases.length)];
  if (target === undefined || target.id === activeCanvasId) {
    return;
  }
  await runtime.canvasList.dispatch('activateCanvas', { canvasId: target.id });
}
