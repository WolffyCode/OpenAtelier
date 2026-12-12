import { describeTab } from '@openatelier/client-core';
import type { DisplayText, TabId } from '@openatelier/sdk';
import {
  componentsContract,
  notificationsContract,
  useReadyComponent,
  useReadyState,
} from '@openatelier/ui';
import { useShellService } from '../shell-service.ts';

const FALLBACK_ICON = 'square';

/**
 * 挂着的一份内容叫什么（需求 0273）：组件按此刻的状态给的标题，给不出来用组件 id。设置里的卡用它写读屏的名字；画布的页签另有
 * 别名、卡片类型顶上的规矩，在画布自己那边算。
 */
export function useContentTitle(contentId: TabId, componentId: string): DisplayText {
  const components = useShellService(componentsContract);
  const { reportError } = useShellService(notificationsContract);
  const ready = useReadyComponent(components, contentId);
  const state = useReadyState(components, contentId);
  return describeTab({
    component: ready?.component,
    state,
    fallback: { title: componentId, icon: FALLBACK_ICON },
    onError: (callbackName, error) => reportError(`${contentId} 的 ${callbackName} 出错了`, error),
  }).title;
}
