import type { KeyboardSettings, ShortcutScope } from '@openatelier/sdk';
import { isInShortcutPopup, ShortcutRoot, type CollectScopes } from '@openatelier/ui';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { isPointerDragging } from '../drag/pointer-drag.ts';
import { useUiStore } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';

// 工作台的快捷键分层（需求 0045），从里到外：插件弹层里再弹出来的菜单、确认框 → 插件弹层（或外壳的菜单、确认框、
// 拖动中）→ 页签里组件画的弹层 → 焦点所在的卡当前页签的组件 → 焦点卡 → 全局。后三层要画布的状态，由画布登记进来

/** 插件弹层登记快捷键用的 key：同一时间只有一个插件弹层。 */
export const OVERLAY_SCOPE_KEY = 'openatelier.workbench/overlay';

/** 没有快捷键、只拦住外层的弹层：外壳的菜单、确认框，拖动中，页签里组件画的弹层。 */
export const BLOCKING_POPUP: ShortcutScope = { layer: 'popup', isBlocking: true, bindings: [] };

interface ScopesSlot {
  get(): CollectScopes | null;
  set(collect: CollectScopes | null): void;
}

const CanvasScopesContext = createContext<ScopesSlot | null>(null);

function createSlot(): ScopesSlot {
  let current: CollectScopes | null = null;
  return {
    get: () => current,
    set: (collect) => {
      current = collect;
    },
  };
}

/** 工作台的按键分发：最外面两层（插件弹层、外壳的菜单和拖动）在这里，画布那几层由当前画布登记。 */
export function WorkbenchShortcuts(props: {
  readonly keyboard: KeyboardSettings;
  readonly children: ReactNode;
}): ReactNode {
  const { runtime } = useWorkbench();
  const ui = useUiStore();
  const [canvasScopes] = useState(createSlot);
  const collectScopes = useCallback<CollectScopes>(
    (target, scopeOf) => {
      const canvas = canvasScopes.get()?.(target, scopeOf) ?? [];
      if (runtime.overlays.current() !== undefined) {
        const overlay = scopeOf(OVERLAY_SCOPE_KEY) ?? BLOCKING_POPUP;
        // 焦点在插件弹层自己画的弹层里（右键菜单、确认框）：那是更里面的一层，插件弹层的快捷键这时不算
        return isInShortcutPopup(target)
          ? [BLOCKING_POPUP, overlay, ...canvas]
          : [overlay, ...canvas];
      }
      const { menu, confirmation } = ui.getState();
      const isShellBusy = menu !== null || confirmation !== null || isPointerDragging();
      return isShellBusy ? [BLOCKING_POPUP, ...canvas] : canvas;
    },
    [runtime, ui, canvasScopes],
  );
  return (
    <ShortcutRoot keyboard={props.keyboard} collectScopes={collectScopes}>
      <CanvasScopesContext value={canvasScopes}>{props.children}</CanvasScopesContext>
    </ShortcutRoot>
  );
}

/** 当前画布登记它那几层：焦点所在的卡里的弹层、页签内容，焦点卡，全局。画布换了、卸掉了就撤掉。 */
export function useCanvasScopes(collect: CollectScopes): void {
  const slot = useContext(CanvasScopesContext);
  if (slot === null) {
    throw new Error('useCanvasScopes 只能在 WorkbenchShortcuts 里面用');
  }
  useEffect(() => {
    slot.set(collect);
    return () => {
      if (slot.get() === collect) {
        slot.set(null);
      }
    };
  }, [slot, collect]);
}
