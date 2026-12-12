import { notificationsContract } from '@openatelier/sdk';
import { describeTab, tabCallbackReporter } from '@openatelier/client-core';
import type { DisplayText, TabId } from '@openatelier/sdk';
import { componentsContract, useReadyComponent, useReadyState } from '@openatelier/ui';
import { useShellService } from '../shell-service.ts';
import { useWorkbench } from '../workbench-context.ts';

const FALLBACK_ICON = 'square';

/**
 * 挂着的一份内容叫什么（需求 0273）：组件按此刻的状态给的标题，给不出来用指向它的卡片类型的名字，再不行用组件 id；组件的回调
 * 出错同一个回调只记一次。设置里的卡用它写读屏的名字；画布的页签另有别名、空白页签的规矩，在画布自己那边算。
 */
export function useContentTitle(contentId: TabId, componentId: string): DisplayText {
  const components = useShellService(componentsContract);
  const { reportError } = useShellService(notificationsContract);
  const { cardTypes } = useWorkbench().runtime;
  const ready = useReadyComponent(components, contentId);
  const state = useReadyState(components, contentId);
  const cardType = cardTypes.findByComponent(componentId);
  return describeTab({
    component: ready?.component,
    state,
    fallback: { title: cardType?.title ?? componentId, icon: cardType?.icon ?? FALLBACK_ICON },
    onError: tabCallbackReporter(contentId, reportError),
  }).title;
}
