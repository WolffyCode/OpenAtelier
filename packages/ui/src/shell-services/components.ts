import { shellComponentsRules } from '@openatelier/protocol';
import {
  pageContractOf,
  type ComponentDefinition,
  type ComponentMountInput,
  type ModelHandle,
  type MountedComponent,
  type TabId,
} from '@openatelier/sdk';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import type { ContentFit } from '../content-fit.ts';
import type { ContentSize } from '../web-view.ts';

/** 挂内容的一方交给 {@link ComponentsApi.render} 的：内容放在哪儿、现在什么情况。 */
export interface ContentSituation {
  readonly size: ContentSize;
  /** 放它的卡是不是当前焦点。 */
  readonly isFocused: boolean;
  /** 只读时视图把输入框禁掉。 */
  readonly isReadOnly: boolean;
  /** 照外框画还是按内容长高（需求 0270），见 {@link ContentFit}；不写是 `frame`。 */
  readonly fit?: ContentFit;
}

/** 建好了的一份内容：它的组件和模型。 */
export interface ReadyComponent {
  readonly component: ComponentDefinition;
  readonly model: ModelHandle;
}

/**
 * 内核的组件宿主 `openatelier.shell/components`（需求 0273）：内容的模型由内核按 id 建、管一生，挂的一方只管位置；画内容、
 * 读建好的模型都经这里。模型和视图分开：模型不依赖 React，视口外的卡也有模型，所以画内容另开 `render`，不在挂的时候回元素。
 */
export interface ComponentsApi {
  /**
   * 挂一份内容（需求 0269）：模型由内核按 id 建、管一生；回的句柄管露没露着和撤掉。插件挂的，插件停了、崩了由服务中介按
   * 「关掉」撤；内核自己挂的要自己撤。
   * @throws 这个 id 已经挂着时
   */
  mount(input: ComponentMountInput): MountedComponent;
  /** 等这份内容的模型建好；建不起来、打不开、撤掉了时得到 `undefined`。 */
  whenReady(tabId: TabId): Promise<ModelHandle | undefined>;
  /** 画这份内容：建模型中、建失败、各种占位、暂停时由内核画对应的样子。 */
  render(tabId: TabId, situation: ContentSituation): ReactNode;
  /** 建好了的模型和它的组件；还没建好、建不起来、没挂着时是 `undefined`。 */
  model(tabId: TabId): ReadyComponent | undefined;
  /** 挂着的内容变了、插件表变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
  /** 登记着的组件；没登记是 `undefined`。 */
  definition(componentId: string): ComponentDefinition | undefined;
  /** 声明接收这种打开请求的组件，按组件 id 排。 */
  acceptorsOf(kind: string): readonly ComponentDefinition[];
  /** 这台主机上有没有用户装的插件：登记着的（含开发版的仓库插件），或插件列表里装着的；系统插件不算（需求 0269）。 */
  hasAnyPlugin(): boolean;
}

/** 组件宿主的契约。 */
export const componentsContract = pageContractOf<ComponentsApi>(shellComponentsRules);

/** 建好了的模型和组件；变了就重画。 */
export function useReadyComponent(
  components: ComponentsApi,
  tabId: TabId,
): ReadyComponent | undefined {
  const subscribe = useCallback(
    (listener: () => void) => components.subscribe(listener),
    [components],
  );
  return useSyncExternalStore(subscribe, () => components.model(tabId));
}

function noSubscription(): () => void {
  return () => undefined;
}

/** 建好了的模型此刻的状态（还没建好是 `undefined`）；模型换了、状态变了就重画。 */
export function useReadyState(components: ComponentsApi, tabId: TabId): unknown {
  const model = useReadyComponent(components, tabId)?.model;
  const subscribe = useCallback(
    (listener: () => void) => (model === undefined ? noSubscription() : model.subscribe(listener)),
    [model],
  );
  return useSyncExternalStore(subscribe, () => model?.getState());
}

/** 这台主机上有没有用户装的插件（系统插件不算）；变了就重算。 */
export function useHasAnyPlugin(components: ComponentsApi): boolean {
  const subscribe = useCallback(
    (listener: () => void) => components.subscribe(listener),
    [components],
  );
  return useSyncExternalStore(subscribe, () => components.hasAnyPlugin());
}
