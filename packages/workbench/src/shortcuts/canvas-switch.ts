import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { ShellShortcut, ShortcutBinding, ShortcutOverrides } from '@openatelier/sdk';
import { activateCanvas } from '../rail/canvas-actions.ts';
import { shellBinding } from './shell-bindings.ts';

// ⌘1…⌘8 按图标栏上的先后：排第几个就是第几张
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

const CANVAS_SWITCH_SHORTCUTS: readonly CanvasSwitchShortcut[] = [
  ...CANVAS_AT_POSITION,
  'switchToLastCanvas',
];

function targetIndexOf(shortcut: CanvasSwitchShortcut, canvasCount: number): number {
  if (shortcut === 'switchToLastCanvas') {
    return canvasCount - 1;
  }
  return CANVAS_AT_POSITION.indexOf(shortcut);
}

/**
 * ⌘1…⌘9 切画布（需求 0198）：跟点图标栏上的画布一样，设置开着时先关设置；没有那一张不做事。放在工作台最外层，
 * 设置开着也能按；菜单、确认框开着和拖动中由分发截下。
 */
export function canvasSwitchBindings(
  runtime: WorkbenchRuntime,
  overrides: ShortcutOverrides,
  reportFailure: (error: unknown) => void,
): ShortcutBinding[] {
  const switchTo = (shortcut: CanvasSwitchShortcut): void => {
    const { canvases } = runtime.canvasList.getState();
    const target = canvases[targetIndexOf(shortcut, canvases.length)];
    if (target !== undefined) {
      activateCanvas(runtime, target.id).catch(reportFailure);
    }
  };
  return CANVAS_SWITCH_SHORTCUTS.map((shortcut) =>
    shellBinding(shortcut, overrides, () => switchTo(shortcut)),
  );
}
