import type { DisplayText, HostId, PluginDiagnosticInfo, PluginId } from '@openatelier/protocol';
import type { ComponentDefinition } from '@openatelier/sdk';
import type { ModelInstance } from '../models/model-instance.ts';
import type { ListedPlugin, PluginTable } from '../plugins/plugin-table.ts';

/**
 * 组件没挂上、是因为它所属的插件怎么了（需求 0255、0260）：正在起、起不来、这会儿取不到、起好了却没登记这个组件、停用了、在更新、
 * 文件被改过、不兼容、在等要的服务、没装。带插件的名字（插件列表里的，没有就是它的 id），占位照它写。
 */
type PluginWaiting<Status extends string, Extra = unknown> = {
  readonly status: Status;
  readonly componentId: string;
  readonly pluginId: PluginId;
  readonly pluginName: DisplayText;
} & Extra;

/**
 * 一个页签的内容现在是什么样：建模型中、能显示了、建失败了、存下来的内容比组件新；组件没挂上时，没有插件提供它，或者按它所属
 * 插件怎么了分（{@link PluginWaiting}）。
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
  | PluginWaiting<'plugin-starting'>
  | PluginWaiting<'plugin-failed', { readonly diagnostic: PluginDiagnosticInfo }>
  | PluginWaiting<'plugin-unreachable'>
  /** 插件起好了，却没登记它声明的这个组件：插件自己的毛病，它后来登记上了页签自己变正常。 */
  | PluginWaiting<'component-unregistered'>
  /** 你停用了插件：内容原样留着，启用后自己变正常。 */
  | PluginWaiting<'plugin-disabled'>
  /** 插件起不来，被自动停用了（设计第 7.2、14.6 节「有问题，已停用」）：重新加载、回到上一个版本以后自己变正常。 */
  | PluginWaiting<'plugin-stopped-by-problem'>
  /** 插件在换版本：新版本起来后按存着的内容画回来。 */
  | PluginWaiting<'plugin-updating'>
  /** 插件的文件被改过，没加载（设计第 14.6 节 `damaged`）：重新装好以后自己变正常。 */
  | PluginWaiting<'plugin-damaged'>
  /** 插件跟软件或它要的系统插件对不上，没加载。 */
  | PluginWaiting<'plugin-incompatible'>
  /** 插件要的服务还没人提供。 */
  | PluginWaiting<'plugin-waiting'>
  /**
   * 这台主机没装这个插件（设计第 7.2 节「需要插件 <名字>」）：卸载过的写明；总清单里能装的带「安装」。装上以后按存着的内容画回来。
   */
  | PluginWaiting<
      'plugin-not-installed',
      { readonly isUninstalled: boolean; readonly canInstall: boolean }
    >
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
      | 'component-unregistered'
      | 'plugin-disabled'
      | 'plugin-stopped-by-problem'
      | 'plugin-updating'
      | 'plugin-damaged'
      | 'plugin-incompatible'
      | 'plugin-waiting'
      | 'plugin-not-installed';
  }
>;

const WAITING_STATUSES: ReadonlySet<TabContent['status']> = new Set([
  'missing-component',
  'plugin-starting',
  'plugin-failed',
  'plugin-unreachable',
  'component-unregistered',
  'plugin-disabled',
  'plugin-stopped-by-problem',
  'plugin-updating',
  'plugin-damaged',
  'plugin-incompatible',
  'plugin-waiting',
  'plugin-not-installed',
]);

// 插件列表里的状态（protocol 的 PLUGIN_LIST_STATES）：这几种页签有自己的占位（设计第 14.6 节）
const LIST_STATE_PLACEHOLDERS: ReadonlyMap<
  string,
  | 'plugin-disabled'
  | 'plugin-updating'
  | 'plugin-damaged'
  | 'plugin-incompatible'
  | 'plugin-waiting'
> = new Map([
  ['disabled', 'plugin-disabled'],
  ['updating', 'plugin-updating'],
  ['damaged', 'plugin-damaged'],
  ['incompatible', 'plugin-incompatible'],
  ['waiting', 'plugin-waiting'],
]);

/** 是不是组件没挂上的占位：插件表一变就要重算。 */
export function isWaitingContent(content: TabContent): content is WaitingContent {
  return WAITING_STATUSES.has(content.status);
}

// 声明了这个组件的插件在这个窗口里到了哪一步
function pageStepOf(
  pluginTable: PluginTable,
  about: Omit<PluginWaiting<never>, 'status'>,
): WaitingContent {
  const status = pluginTable.pageStatusOf(about.pluginId);
  if (status?.phase === 'failed') {
    return { status: 'plugin-failed', ...about, diagnostic: status.diagnostic };
  }
  if (status?.phase === 'unreachable') {
    return { status: 'plugin-unreachable', ...about };
  }
  // 插件登记组件都在 apply 里，起好了还没挂上就是没登记；不算正在启动，等它的人要拿到结果
  if (status?.phase === 'started') {
    return { status: 'component-unregistered', ...about };
  }
  return { status: 'plugin-starting', ...about };
}

// 插件列表说了它怎么了的：没装（注册表里也没人声明这个组件时才算，开发版的仓库插件不在列表的「装着」里）、停用、在更新、
// 文件被改过、不兼容、在等服务；列表里看不出的是 undefined
function listedContentOf(
  listed: ListedPlugin,
  about: { readonly componentId: string; readonly isDeclared: boolean },
): WaitingContent | undefined {
  const known = { componentId: about.componentId, pluginId: listed.id, pluginName: listed.name };
  if (!listed.isInstalled) {
    if (about.isDeclared) {
      return undefined;
    }
    const { isUninstalled, canInstall } = listed;
    return { status: 'plugin-not-installed', ...known, isUninstalled, canInstall };
  }
  if (listed.state === 'disabled' && listed.isStoppedByProblem) {
    return { status: 'plugin-stopped-by-problem', ...known };
  }
  const status = LIST_STATE_PLACEHOLDERS.get(listed.state);
  return status === undefined ? undefined : { status, ...known };
}

/**
 * 组件没挂上时页签画哪种占位：插件列表里提供它的插件没装、停用了、在更新、文件被改过、不兼容、在等服务，就画那几种；注册表里
 * 没有插件声明它、列表里也认不出是谁就是没有插件提供；别的按声明它的插件在这个窗口里到了哪一步（起不来、取不到、没登记，
 * 还没触发、正在起都算正在启动）。
 */
export function waitingContentOf(pluginTable: PluginTable, componentId: string): WaitingContent {
  const pluginId = pluginTable.declaredOwnerOf(componentId);
  const listed = pluginTable.listedOwnerOf(componentId);
  const fromList =
    listed === undefined
      ? undefined
      : listedContentOf(listed, { componentId, isDeclared: pluginId !== undefined });
  if (fromList !== undefined) {
    return fromList;
  }
  if (pluginId === undefined) {
    return { status: 'missing-component', componentId };
  }
  return pageStepOf(pluginTable, {
    componentId,
    pluginId,
    pluginName: pluginTable.nameOf(pluginId),
  });
}

// 还会自己往下走的几种：建模型中、插件正在起、在更新（起好了组件挂上就建模型，起不来、取不到、没登记会换成那几种占位）
const PENDING_STATUSES: ReadonlySet<TabContent['status']> = new Set([
  'loading',
  'plugin-starting',
  'plugin-updating',
]);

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
