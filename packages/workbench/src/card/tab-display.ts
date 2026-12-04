import {
  describeTab,
  type TabDisplay,
  type TabState,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import { useCallback, useSyncExternalStore } from 'react';
import { messages } from '../messages.ts';
import { useTabContent } from '../runtime-hooks.ts';
import { useWorkbench } from '../workbench-context.ts';

const FALLBACK_ICON = 'square';
const BLANK_TAB_ICON = 'layout-grid';

// 同一个页签的同一个回调出错只记一次：页签条每次重画都会再算一遍
const reportedFailures = new Set<string>();

/** 页签条上显示的标题、图标、未保存标记；空白页签由外壳给，组件给不出来时用卡片类型的顶上。 */
export function readTabDisplay(
  runtime: WorkbenchRuntime,
  tab: TabState,
  state: unknown,
): TabDisplay {
  if (tab.kind === 'blank') {
    return { title: messages.ref('blankTab'), icon: BLANK_TAB_ICON, isDirty: false };
  }
  const content = runtime.tabContent(tab.id);
  const cardType = runtime.cardTypes.findByComponent(tab.component);
  return describeTab({
    component: content?.status === 'ready' ? content.component : undefined,
    state,
    fallback: { title: cardType?.title ?? tab.component, icon: cardType?.icon ?? FALLBACK_ICON },
    onError: (callbackName, error) => {
      const key = `${tab.id}:${callbackName}`;
      if (!reportedFailures.has(key)) {
        reportedFailures.add(key);
        runtime.reportError(`页签 ${tab.id} 的 ${callbackName} 出错了`, error);
      }
    },
  });
}

/** 页签现在的状态（模型没建好时是 `undefined`）。 */
export function currentTabState(runtime: WorkbenchRuntime, tab: TabState): unknown {
  const content = runtime.tabContent(tab.id);
  return content?.status === 'ready' ? content.model.getState() : undefined;
}

function noSubscription(): () => void {
  return () => undefined;
}

// 页签模型的状态变了就重画：标题、图标、未保存标记都可能跟着变
function useTabState(tab: TabState): unknown {
  const content = useTabContent(tab.id);
  const model = content?.status === 'ready' ? content.model : undefined;
  const subscribe = useCallback(
    (listener: () => void) => (model === undefined ? noSubscription() : model.subscribe(listener)),
    [model],
  );
  return useSyncExternalStore(subscribe, () => model?.getState());
}

/** 页签现在怎么显示（标题、图标、未保存标记），跟着页签模型的状态变；页签条和状态栏共用。 */
export function useTabDisplay(tab: TabState): TabDisplay {
  const { runtime } = useWorkbench();
  return readTabDisplay(runtime, tab, useTabState(tab));
}
