import type { HostId } from '@openatelier/protocol';
import type {
  CardId,
  ComponentDefinition,
  FocusResult,
  JsonValue,
  ModelDefinition,
  OpenLocation,
  OpenRequest,
  OpenResult,
  TabId,
} from '@openatelier/sdk';
import type { Context, Fiber } from 'cordis';
import { fiberChain } from '../fiber-chain.ts';
import { createModelInstance, type ModelInstance } from '../models/model-instance.ts';
import { createChangeNotifier } from '../notifier.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';
import type { ComponentRegistryService } from '../registries/component-registry.ts';
import type { RestoredTabState } from '../canvas-storage/tab-state.ts';
import {
  isWaitingContent,
  waitingContentOf,
  whenModelReady,
  type TabContent,
} from './tab-content.ts';

/**
 * 宿主回调（需求 0264）：挂组件的一方（画布的页签、设置里的卡）交给内核的，组件发出的请求交回给它。现在只有打开，
 * 关自己、改标题这几样等第一个用到的组件再加。
 */
export interface ComponentHostCallbacks {
  /** 组件的 `ctx.open`：画布上交给打开路由，设置里在右边开下一张。 */
  readonly open: {
    request(request: OpenRequest): Promise<OpenResult>;
    locate(kind: string, target: JsonValue): OpenLocation[];
    focus(cardId: CardId, tabId: TabId): Promise<FocusResult>;
  };
}

/** 组件的内容存在哪（需求 0273）：画布给，页签的内容跟着画布存；设置里的卡不存，不给。 */
export interface ComponentStorage {
  /** 读这份内容存着的样子：校验、必要时迁移。 */
  restore(definition: ModelDefinition): RestoredTabState;
  /** 模型建好了，盯着它的内容写进存储；回的函数撤掉盯着，`shouldFlush` 为真时先把还没写的写掉。 */
  track(
    model: ModelInstance,
    definition: ModelDefinition,
  ): (options: { readonly shouldFlush: boolean }) => void;
  /** 存储写完再调 `run`：关掉的页签等删内容的那个事务成功再销毁模型。 */
  afterSaved(run: () => void): void;
  /** 此刻是不是只读：模型据此拒掉改内容的命令。 */
  isReadOnly(): boolean;
}

/** {@link ComponentHost.mount} 的参数。 */
export interface MountInput {
  /** 这份内容的 id：画布上是页签 id，设置里是卡的内容 id；一个 id 同时只能挂一份。 */
  readonly tabId: TabId;
  readonly componentId: string;
  /** 内容对着哪台主机（需求 0255）：触发插件时请这台带起后台部分；没有就只起前端部分。 */
  readonly hostId?: HostId | undefined;
  readonly params: JsonValue;
  readonly host: ComponentHostCallbacks;
  readonly storage?: ComponentStorage | undefined;
}

/** 怎么撤：`closed` 是关掉了，有存储的等存储写完再销毁模型；`reload` 是整个重读，直接销毁，没写的不写。 */
export type ComponentRelease = 'closed' | 'reload';

/**
 * 挂上的一份内容：挂的一方只管露没露着和撤掉。按 id 读内容、等建好、重试在 {@link ComponentHost} 上：打开路由、内容区的
 * 「重试」按 id 找，不经挂的一方。
 */
export interface MountedComponent {
  /** 露着的模型恢复，没露着的暂停；模型还没建好时记下，建好了照着办。 */
  setActive(isActive: boolean): void;
  release(how: ComponentRelease): void;
}

/** 组件宿主建好时要的东西。 */
export interface ComponentHostParts {
  /** 模型挂在哪个上下文下面：内核的，挂它的一方换了也不带走模型。 */
  readonly home: Context;
  readonly components: ComponentRegistryService;
  readonly pluginTable: PluginTable;
}

interface MountEntry {
  readonly input: MountInput;
  content: TabContent;
  isActive: boolean;
  stopTracking: ((options: { readonly shouldFlush: boolean }) => void) | undefined;
}

function applyActivation(model: ModelInstance, isActive: boolean): void {
  if (isActive) {
    model.activate();
  } else {
    model.deactivate();
  }
}

/**
 * 内核的组件宿主（需求 0264、0273）：按 id 建组件的模型、管它的一生（建、按插件换占位、重建、暂停恢复、撤），组件发的请求
 * 按模型的 fiber 交回挂它的一方。内容的位置归挂它的一方，模型实例归这里：视口外的卡也挂着，只是暂停。
 */
export class ComponentHost {
  private readonly home: Context;
  private readonly components: ComponentRegistryService;
  private readonly pluginTable: PluginTable;
  private readonly entries = new Map<TabId, MountEntry>();
  private readonly hosts = new WeakMap<Fiber, ComponentHostCallbacks>();
  private readonly changes = createChangeNotifier();

  constructor(parts: ComponentHostParts) {
    this.home = parts.home;
    this.components = parts.components;
    this.pluginTable = parts.pluginTable;
    this.components.subscribe(() => this.handleComponentsChange());
    this.pluginTable.subscribe(() => this.handlePluginTableChange());
  }

  /** 挂一份内容、建它的模型。 @throws 这个 id 已经挂着时 */
  mount(input: MountInput): MountedComponent {
    if (this.entries.has(input.tabId)) {
      throw new Error(`${input.tabId} 已经挂着了`);
    }
    const entry: MountEntry = {
      input,
      content: { status: 'loading', componentId: input.componentId },
      isActive: false,
      stopTracking: undefined,
    };
    this.entries.set(input.tabId, entry);
    this.start(entry);
    return {
      setActive: (isActive) => this.setActive(entry, isActive),
      release: (how) => this.release(entry, how),
    };
  }

  /** 这份内容此刻什么样；没挂着时是 `undefined`。 */
  content(tabId: TabId): TabContent | undefined {
    return this.entries.get(tabId)?.content;
  }

  /** 这份内容的模型此刻在跑没有（建好了、没暂停）；暂停的不挂视图。 */
  isActive(tabId: TabId): boolean {
    const content = this.content(tabId);
    return content?.status === 'ready' && content.model.isActive;
  }

  /** 等这份内容的模型建好；建不起来、打不开、撤掉了时得到 `undefined`。 */
  whenReady(tabId: TabId): Promise<ModelInstance | undefined> {
    return whenModelReady(
      () => this.content(tabId),
      (listener) => this.changes.subscribe(listener),
    );
  }

  /** 建失败了再建一次：撤掉模型、按现在的组件重建；没挂着时什么都不做。 */
  retry(tabId: TabId): void {
    const entry = this.entries.get(tabId);
    if (entry !== undefined) {
      this.restart(entry);
    }
  }

  /** 哪份内容变了、暂停或恢复了、撤掉了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 调用方所在的 fiber 属于哪个组件模型，交回挂它的一方的宿主回调；不在任何组件模型里时是 `undefined`。 */
  hostOf(fiber: Fiber): ComponentHostCallbacks | undefined {
    return fiberChain(fiber)
      .map((each) => this.hosts.get(each))
      .find((each) => each !== undefined);
  }

  private start(entry: MountEntry): void {
    const { componentId, hostId } = entry.input;
    const component = this.components.get(componentId);
    if (component === undefined) {
      // 组件挂上以后按「组件来了就重建」画出来
      this.setContent(entry, waitingContentOf(this.pluginTable, componentId));
    } else {
      this.load(entry, component);
    }
    // 要画了就触发它的插件（设计第 7.2 节）：前端部分起过了也照样叫，对着的主机还没请过的这时请它带起后台部分。
    // 先填好内容再叫：触发会同步通知插件表，那时这份内容不能空着（等它的会当成「撤掉了」）
    this.pluginTable.requestComponent(componentId, hostId ?? null);
  }

  // 按挂上的组件建模型：先读存着的内容，比组件新就打不开；建好之前是「建模型中」
  private load(entry: MountEntry, component: ComponentDefinition): void {
    const { tabId, params, storage } = entry.input;
    const restored = storage?.restore(component.model) ?? { kind: 'fresh' };
    if (restored.kind === 'newer') {
      this.setContent(entry, { status: 'newer-content', componentId: component.id });
      return;
    }
    const loading: TabContent = { status: 'loading', componentId: component.id };
    this.setContent(entry, loading);
    createModelInstance({
      parent: this.home,
      id: tabId,
      definition: component.model,
      params,
      prepareContext: (context) => this.pluginTable.adopt(context, component.id),
      persisted: restored.kind === 'restored' ? restored.persisted : undefined,
      isReadOnly: () => storage?.isReadOnly() ?? false,
    }).then(
      (model) => this.finish(entry, { loading, component }, model),
      (error: unknown) => this.fail(entry, loading, error),
    );
  }

  private finish(
    entry: MountEntry,
    request: { readonly loading: TabContent; readonly component: ComponentDefinition },
    model: ModelInstance,
  ): void {
    const { input } = entry;
    if (!this.isMounted(entry) || entry.content !== request.loading) {
      // 建好之前已经撤掉或者重建了，这个实例没人要
      this.disposeModel(model);
      return;
    }
    entry.stopTracking = input.storage?.track(model, request.component.model);
    this.hosts.set(model.context.fiber, input.host);
    applyActivation(model, entry.isActive);
    this.setContent(entry, {
      status: 'ready',
      componentId: request.component.id,
      component: request.component,
      model,
      hostId: input.hostId,
    });
  }

  private fail(entry: MountEntry, loading: TabContent, error: unknown): void {
    this.logError(
      `页签 ${entry.input.tabId} 的内容建不起来（组件 ${entry.input.componentId}）`,
      error,
    );
    if (this.isMounted(entry) && entry.content === loading) {
      this.setContent(entry, { status: 'failed', componentId: loading.componentId, error });
    }
  }

  private setActive(entry: MountEntry, isActive: boolean): void {
    entry.isActive = isActive;
    const { content } = entry;
    if (content.status !== 'ready' || content.model.isActive === isActive) {
      return;
    }
    applyActivation(content.model, isActive);
    this.changes.notify();
  }

  // 重试、组件挂上或卸掉时：先把没写的内容写掉再撤模型，撤和建之间不通知，等它的人不会读到「撤掉了」
  private restart(entry: MountEntry): void {
    this.dropModel(entry, { shouldFlush: true, isAfterSave: false });
    this.start(entry);
  }

  private release(entry: MountEntry, how: ComponentRelease): void {
    if (!this.isMounted(entry)) {
      return;
    }
    this.entries.delete(entry.input.tabId);
    // 关掉的、有存储的等存储写完（布局和删内容的那个事务成功）再销毁
    const isAfterSave = how === 'closed' && entry.input.storage !== undefined;
    this.dropModel(entry, { shouldFlush: false, isAfterSave });
    this.changes.notify();
  }

  private dropModel(
    entry: MountEntry,
    how: { readonly shouldFlush: boolean; readonly isAfterSave: boolean },
  ): void {
    entry.stopTracking?.({ shouldFlush: how.shouldFlush });
    entry.stopTracking = undefined;
    const { content } = entry;
    entry.content = { status: 'loading', componentId: entry.input.componentId };
    if (content.status !== 'ready') {
      return;
    }
    this.hosts.delete(content.model.context.fiber);
    const { storage } = entry.input;
    if (how.isAfterSave && storage !== undefined) {
      storage.afterSaved(() => this.disposeModel(content.model));
    } else {
      this.disposeModel(content.model);
    }
  }

  // 组件卸掉了，挂着的变成占位；又装上了就重新建
  private handleComponentsChange(): void {
    for (const entry of this.entries.values()) {
      const isRegistered = this.components.get(entry.input.componentId) !== undefined;
      if (isWaitingContent(entry.content) === isRegistered) {
        this.restart(entry);
      }
    }
  }

  // 组件还没挂上的跟着插件表换占位（需求 0255）：正在启动、起不来、取不到。声明它的插件这一代还没触发过的（注册表比内容
  // 晚到、换了代）再请一次；触发过的不再叫：取不到的由触发器等重连再取
  private handlePluginTableChange(): void {
    for (const entry of this.entries.values()) {
      if (!isWaitingContent(entry.content)) {
        continue;
      }
      const { componentId, hostId } = entry.input;
      if (this.pluginTable.isAwaitingTrigger(componentId)) {
        this.pluginTable.requestComponent(componentId, hostId ?? null);
      }
      const next = waitingContentOf(this.pluginTable, componentId);
      if (JSON.stringify(next) !== JSON.stringify(entry.content)) {
        this.setContent(entry, next);
      }
    }
  }

  private isMounted(entry: MountEntry): boolean {
    return this.entries.get(entry.input.tabId) === entry;
  }

  private setContent(entry: MountEntry, content: TabContent): void {
    entry.content = content;
    this.changes.notify();
  }

  private disposeModel(model: ModelInstance): void {
    this.hosts.delete(model.context.fiber);
    model
      .dispose()
      .catch((error: unknown) => this.logError(`页签 ${model.id} 的模型没能销毁干净`, error));
  }

  private logError(message: string, error: unknown): void {
    this.home.logger('component-host').error(message, error);
  }
}
