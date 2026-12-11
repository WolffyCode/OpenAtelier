import type { HostId, PluginDiagnosticInfo, PluginId } from '@openatelier/protocol';
import type { ComponentDefinition } from '@openatelier/sdk';
import type { ModelInstance } from '../models/model-instance.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';

/**
 * 一个页签的内容现在是什么样：建模型中、能显示了、建失败了、存下来的内容比组件新；组件没挂上时按它所属插件到了哪一步分
 * （需求 0255）：没有插件声明这个组件、插件正在起、起不来、这会儿取不到（重连后再取）、起好了却没登记它声明的这个组件。
 */
export type TabContent =
  | { readonly status: 'loading'; readonly componentId: string }
  | {
      readonly status: 'ready';
      readonly componentId: string;
      readonly component: ComponentDefinition;
      readonly model: ModelInstance;
      /** 页签对着哪台主机，交给视图的 `ViewProps.hostId`；页签没记（旧画布、设置里的卡）时没有。 */
      readonly hostId?: HostId | undefined;
    }
  | { readonly status: 'failed'; readonly componentId: string; readonly error: unknown }
  | { readonly status: 'missing-component'; readonly componentId: string }
  | {
      readonly status: 'plugin-starting';
      readonly componentId: string;
      readonly pluginId: PluginId;
    }
  | {
      readonly status: 'plugin-failed';
      readonly componentId: string;
      readonly pluginId: PluginId;
      readonly diagnostic: PluginDiagnosticInfo;
    }
  | {
      readonly status: 'plugin-unreachable';
      readonly componentId: string;
      readonly pluginId: PluginId;
    }
  /** 插件起好了，却没登记它声明的这个组件：插件自己的毛病，它后来登记上了页签自己变正常。 */
  | {
      readonly status: 'component-unregistered';
      readonly componentId: string;
      readonly pluginId: PluginId;
    }
  /** 存下来的内容版本比组件声明的新：打不开，内容原样留着，不写不删。 */
  | { readonly status: 'newer-content'; readonly componentId: string };

/** 组件没挂上时的几种占位（{@link waitingContentOf} 算出来的）。 */
export type WaitingContent = Extract<
  TabContent,
  {
    status:
      | 'missing-component'
      | 'plugin-starting'
      | 'plugin-failed'
      | 'plugin-unreachable'
      | 'component-unregistered';
  }
>;

const WAITING_STATUSES: ReadonlySet<TabContent['status']> = new Set([
  'missing-component',
  'plugin-starting',
  'plugin-failed',
  'plugin-unreachable',
  'component-unregistered',
]);

/** 是不是组件没挂上的占位：插件表一变就要重算。 */
export function isWaitingContent(content: TabContent): content is WaitingContent {
  return WAITING_STATUSES.has(content.status);
}

/**
 * 组件没挂上时页签画哪种占位：没有插件声明它；声明它的插件起不来、取不到、起好了却没登记它；别的（还没触发、正在起）都算
 * 正在启动。
 */
export function waitingContentOf(pluginTable: PluginTable, componentId: string): WaitingContent {
  const pluginId = pluginTable.declaredOwnerOf(componentId);
  if (pluginId === undefined) {
    return { status: 'missing-component', componentId };
  }
  const status = pluginTable.pageStatusOf(pluginId);
  if (status?.phase === 'failed') {
    return { status: 'plugin-failed', componentId, pluginId, diagnostic: status.diagnostic };
  }
  if (status?.phase === 'unreachable') {
    return { status: 'plugin-unreachable', componentId, pluginId };
  }
  // 插件登记组件都在 apply 里，起好了还没挂上就是没登记；不算正在启动，等它的人要拿到结果
  if (status?.phase === 'started') {
    return { status: 'component-unregistered', componentId, pluginId };
  }
  return { status: 'plugin-starting', componentId, pluginId };
}

// 还会自己往下走的几种：建模型中、插件正在起（起好了组件挂上就建模型，起不来、取不到会换成那两种占位）
const PENDING_STATUSES: ReadonlySet<TabContent['status']> = new Set(['loading', 'plugin-starting']);

/**
 * 等内容的模型建好，插件正在起的也等；建不起来、打不开、插件起不来或取不到、页签没了时得到 `undefined`。`subscribe` 在内容
 * 变了时调监听者。
 */
export function whenModelReady(
  readContent: () => TabContent | undefined,
  subscribe: (listener: () => void) => () => void,
): Promise<ModelInstance | undefined> {
  return new Promise((resolve) => {
    const settle = (): boolean => {
      const content = readContent();
      if (content !== undefined && PENDING_STATUSES.has(content.status)) {
        return false;
      }
      resolve(content?.status === 'ready' ? content.model : undefined);
      return true;
    };
    if (settle()) {
      return;
    }
    const unsubscribe = subscribe(() => {
      if (settle()) {
        unsubscribe();
      }
    });
  });
}
