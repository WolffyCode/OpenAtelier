import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { ModelHandle } from '@openatelier/sdk';
import type { ComponentsApi, ReadyComponent } from '@openatelier/ui';
import { TabContentView } from './tab-content.tsx';

/**
 * 组件宿主服务 `openatelier.shell/components` 的实现（需求 0273）：模型由运行时上的组件宿主按 id 建、管一生，这里开给挂内容的
 * 一方画内容、读建好的模型、读组件登记表。工作台装配时挂进内核。
 */
export function componentsServiceOf(
  runtime: Pick<WorkbenchRuntime, 'componentHost' | 'components' | 'pluginTable'>,
): ComponentsApi {
  const { componentHost, components, pluginTable } = runtime;
  // 同一个模型回同一个对象：读的一方在 useSyncExternalStore 里拿它当快照
  const readyByModel = new WeakMap<ModelHandle, ReadyComponent>();
  return {
    // 只取挂内容的那几样：主机、存储是画布那一半才给的，不经门面开
    mount: ({ tabId, componentId, params, host }) =>
      componentHost.mount({ tabId, componentId, params, host }),
    whenReady: (tabId) => componentHost.whenReady(tabId),
    render: (tabId, situation) => <TabContentView tabId={tabId} {...situation} />,
    model: (tabId) => {
      const content = componentHost.content(tabId);
      if (content?.status !== 'ready') {
        return undefined;
      }
      const known = readyByModel.get(content.model);
      if (known?.component === content.component) {
        return known;
      }
      const ready: ReadyComponent = { component: content.component, model: content.model };
      readyByModel.set(content.model, ready);
      return ready;
    },
    subscribe: (listener) => {
      const stopContents = componentHost.subscribe(listener);
      const stopPlugins = pluginTable.subscribe(listener);
      return () => {
        stopContents();
        stopPlugins();
      };
    },
    definition: (componentId) => components.get(componentId),
    acceptorsOf: (kind) => components.acceptorsOf(kind),
    hasAnyPlugin: () => pluginTable.hasAnyPlugin(),
  };
}
