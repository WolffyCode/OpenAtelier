import type {
  CardId,
  ComponentDefinition,
  SettingsCardWidth,
  TabId,
  JsonValue,
} from '@openatelier/sdk';
import type { Context } from 'cordis';
import { createModelInstance, type ModelInstance } from '../models/model-instance.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';
import { createChangeNotifier } from '../notifier.ts';
import type { ComponentRegistryService } from '../registries/component-registry.ts';
import type { ComponentHost, ComponentHostCallbacks } from '../runtime/component-host.ts';
import {
  isWaitingContent,
  waitingContentOf,
  whenModelReady,
  type TabContent,
} from '../runtime/tab-content.ts';

/** 设置里的一张卡：放着哪个组件、什么参数。`contentId` 是它的内容的 id，跟画布上页签的 id 一个用法。 */
export interface SettingsCard {
  readonly id: CardId;
  readonly contentId: TabId;
  readonly component: string;
  readonly params: JsonValue;
}

/** 设置里的一列：多宽，从上到下几张卡。 */
export interface SettingsColumn {
  readonly width: SettingsCardWidth;
  readonly cards: readonly SettingsCard[];
}

/** 设置里的卡建好模型时登记给内核组件宿主的（需求 0264）：组件发的打开请求交回设置页。 */
export interface SettingsCardHost {
  readonly componentHost: ComponentHost;
  callbacksOf(card: SettingsCard): ComponentHostCallbacks;
}

interface ContentEntry {
  readonly card: SettingsCard;
  content: TabContent;
}

/**
 * 设置里每张卡的模型：建、暂停、恢复、销毁（需求 0048）。模型挂在工作台的上下文上，不在哪张画布下面；
 * 不进存储，收掉就没了，也不看画布的只读。
 */
export class SettingsContents {
  private readonly home: Context;
  private readonly pluginTable: PluginTable;
  private readonly components: ComponentRegistryService;
  private readonly entries = new Map<TabId, ContentEntry>();
  private readonly host: SettingsCardHost;
  private readonly changes = createChangeNotifier();
  private activeIds: ReadonlySet<TabId> = new Set();

  constructor(
    home: Context,
    parts: {
      readonly components: ComponentRegistryService;
      readonly pluginTable: PluginTable;
      readonly host: SettingsCardHost;
    },
  ) {
    const { components, pluginTable } = parts;
    this.home = home;
    this.pluginTable = pluginTable;
    this.components = components;
    this.host = parts.host;
    components.subscribe(() => this.handleComponentsChange());
    pluginTable.subscribe(() => this.handlePluginTableChange());
  }

  get(contentId: TabId): TabContent | undefined {
    return this.entries.get(contentId)?.content;
  }

  /** 建这张卡的模型；建失败了再调一次就是重试。 */
  start(card: SettingsCard): void {
    // 卡要画了就触发它的插件；设置里的卡不对着哪台主机，跟没记主机的页签一样只起前端部分（需求 0255）
    this.pluginTable.requestComponent(card.component, null);
    const component = this.components.get(card.component);
    if (component === undefined) {
      // 组件挂上以后重起这张卡（需求 0250）
      this.set(card, waitingContentOf(this.pluginTable, card.component));
      return;
    }
    const loading: TabContent = { status: 'loading', componentId: card.component };
    this.set(card, loading);
    createModelInstance({
      parent: this.home,
      id: card.contentId,
      definition: component.model,
      params: card.params,
      prepareContext: (context) => this.pluginTable.adopt(context, component.id),
    }).then(
      (model) => this.finish({ card, loading, component }, model),
      (error: unknown) => {
        this.logError(`设置里的卡 ${card.component} 建不起来`, error);
        if (this.get(card.contentId) === loading) {
          this.set(card, { status: 'failed', componentId: card.component, error });
        }
      },
    );
  }

  /** 重试建失败的那张；不是设置里的卡时什么都不做。 */
  retry(contentId: TabId): void {
    const entry = this.entries.get(contentId);
    if (entry !== undefined) {
      this.start(entry.card);
    }
  }

  /** 收掉这张卡：销毁它的模型。 */
  drop(card: SettingsCard): void {
    const content = this.get(card.contentId);
    this.entries.delete(card.contentId);
    if (content?.status === 'ready') {
      this.disposeModel(content.model);
    }
    this.changes.notify();
  }

  /** 现在看得见哪些卡：它们的模型恢复，别的暂停。 */
  setActive(contentIds: ReadonlySet<TabId>): void {
    this.activeIds = contentIds;
    this.entries.forEach((entry, contentId) => this.updateActivation(contentId, entry.content));
    this.changes.notify();
  }

  /** 等这张卡的模型建好；建不起来、卡收掉了时得到 `undefined`。 */
  whenReady(card: SettingsCard): Promise<ModelInstance | undefined> {
    return whenModelReady(
      () => this.get(card.contentId),
      (listener) => this.changes.subscribe(listener),
    );
  }

  /** 哪张卡的内容变了、暂停或恢复了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  private finish(
    request: { card: SettingsCard; loading: TabContent; component: ComponentDefinition },
    model: ModelInstance,
  ): void {
    const { card, loading, component } = request;
    if (this.get(card.contentId) !== loading) {
      // 建好之前卡已经收掉或者重建了，这个实例没人要
      this.disposeModel(model);
      return;
    }
    this.host.componentHost.attach(model.context.fiber, this.host.callbacksOf(card));
    const content: TabContent = { status: 'ready', componentId: component.id, component, model };
    this.updateActivation(card.contentId, content);
    this.set(card, content);
  }

  // 组件卸掉了，开着的变成打不开；又装上了就重新建。重建的那张会排到表的最后、再走到一次，那时状态已经对上，不会再建
  private handleComponentsChange(): void {
    for (const { card, content } of this.entries.values()) {
      const isRegistered = this.components.get(card.component) !== undefined;
      const isMissing = isWaitingContent(content);
      if (isMissing === isRegistered) {
        this.drop(card);
        this.start(card);
      }
    }
  }

  // 组件没挂上的卡跟着插件表换占位，跟画布上的页签同一个规矩（需求 0255）
  private handlePluginTableChange(): void {
    for (const { card, content } of this.entries.values()) {
      if (!isWaitingContent(content)) {
        continue;
      }
      if (this.pluginTable.isAwaitingTrigger(card.component)) {
        this.pluginTable.requestComponent(card.component, null);
      }
      const next = waitingContentOf(this.pluginTable, card.component);
      if (JSON.stringify(next) !== JSON.stringify(content)) {
        this.set(card, next);
      }
    }
  }

  private updateActivation(contentId: TabId, content: TabContent): void {
    if (content.status !== 'ready') {
      return;
    }
    if (this.activeIds.has(contentId)) {
      content.model.activate();
    } else {
      content.model.deactivate();
    }
  }

  private set(card: SettingsCard, content: TabContent): void {
    this.entries.set(card.contentId, { card, content });
    this.changes.notify();
  }

  private disposeModel(model: ModelInstance): void {
    this.host.componentHost.detach(model.context.fiber);
    model
      .dispose()
      .catch((error: unknown) => this.logError(`设置里的卡 ${model.type} 没能销毁干净`, error));
  }

  private logError(message: string, error: unknown): void {
    this.home.logger('settings').error(message, error);
  }
}
