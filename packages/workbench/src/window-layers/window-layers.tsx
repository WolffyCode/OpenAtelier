import type { LayerOccupant } from '@openatelier/client-core';
import type { LayerId } from '@openatelier/sdk';
import {
  RenderErrorBoundary,
  shortcutsContract,
  useKeyboardSettings,
  type CollectScopes,
} from '@openatelier/ui';
import {
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { coveredCanvasScope } from '../shortcuts/covered-canvas.ts';
import { useShellService } from '../shell-service.ts';
import { useWorkbench } from '../workbench-context.ts';

// React 画得了的：元素、字、数，或者什么都不画
function isRenderable(value: unknown): value is ReactNode {
  const isText = typeof value === 'string' || typeof value === 'number';
  return value === null || isText || isValidElement(value);
}

// 插件的 render 在内核的树里调：插件的根跟着内核的 context（语言、外观、快捷键作用域）走，抛错由外面那层错误边界接
function LayerRoot(props: { readonly render: () => unknown }): ReactNode {
  const node = props.render();
  if (!isRenderable(node)) {
    throw new TypeError('窗口层的 render 要交回 React 元素');
  }
  return node;
}

/** 这一层此刻挂着的（需求 0265）；没人是 undefined。 */
function useLayerOccupant(layer: LayerId): LayerOccupant | undefined {
  const { windowLayers } = useWorkbench().runtime;
  return useSyncExternalStore(
    (listener) => windowLayers.subscribe(listener),
    () => windowLayers.occupantOf(layer),
  );
}

/**
 * 内核窗口上的一层（需求 0265，方案第 2.3 节）：界面系统插件经 `ctx.layers.mount` 挂的根。每层套内核自己的错误边界，一层画不
 * 出来只换掉这一层（换成空的），别的层照常。层级由插件自己的根照 `--oa-z-*` 定，这里不包盒子，不挡别的层的点击。
 */
export function WindowLayer(props: { readonly layer: LayerId }): ReactNode {
  const { runtime } = useWorkbench();
  const occupant = useLayerOccupant(props.layer);
  if (occupant === undefined) {
    return null;
  }
  return (
    <RenderErrorBoundary
      key={occupant.serial}
      onError={(error) =>
        runtime.reportError(`插件 ${occupant.owner} 挂在 ${props.layer} 层的根画不出来`, error)
      }
      renderFallback={() => null}
    >
      <LayerRoot render={occupant.render} />
    </RenderErrorBoundary>
  );
}

/**
 * 整窗面板层有人时（需求 0265）：画布的键在最外面截下、不做事（同设置开着时）；面板撤掉、画布层去掉 `inert` 的那次提交以后，
 * 焦点还给挂面板之前的元素。回面板层有没有人，画布层按它设 `inert`。
 */
export function usePanelLayer(): boolean {
  const { runtime } = useWorkbench();
  const isPanelShown = useLayerOccupant('panel') !== undefined;
  const shortcuts = useShellService(shortcutsContract);
  const { overrides } = useKeyboardSettings();
  const collect = useCallback<CollectScopes>(
    () => [coveredCanvasScope(shortcuts, overrides)],
    [shortcuts, overrides],
  );
  useEffect(
    () => (isPanelShown ? shortcuts.setPageScopes(collect) : undefined),
    [shortcuts, collect, isPanelShown],
  );
  useLayoutEffect(() => {
    if (!isPanelShown) {
      runtime.windowLayers.returnFocus();
    }
  }, [runtime, isPanelShown]);
  return isPanelShown;
}
