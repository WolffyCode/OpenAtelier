import {
  type CapabilityReport,
  type Cursor,
  type DisplayText,
  type PluginId,
  type ServiceContract,
  type ServiceContractDescription,
  type ServiceStatus,
  type TopicSpec,
} from '@openatelier/protocol';
import type {
  ServiceImplementation,
  SourcePosition,
  TopicImplementation,
  TopicSink,
} from '@openatelier/sdk';
import type { RegisteredService, RemoteHub, ServiceBinding } from '../remote/remote-hub.ts';

const NOT_RUNNING: DisplayText = { 'zh-CN': '提供它的插件没在跑', en: 'Its plugin is not running' };
const AVAILABLE: CapabilityReport = { available: true };

// 话题 epoch 里各段的分隔：`<hostEpoch>~<提供方 id>~<代数>~<提供方自己的 epoch>`
const EPOCH_SEPARATOR = '~';

/** 挂上的一份实现：哪一代挂的、现在报的能力。摘的时候认它，晚到的旧一代摘不掉新一代的。 */
interface Attachment {
  readonly binding: ServiceBinding;
  capability: CapabilityReport;
}

function positionWith(tag: string, position: SourcePosition): SourcePosition {
  return { epoch: `${tag}${position.epoch}`, seq: position.seq };
}

/**
 * 由提供方编序号的话题，epoch 带上「hostEpoch + 提供方 id + 代数」（设计第 5.3 节）：推出去时包上，订阅带来的游标是这一代的
 * 就拆开交给提供方；不是这一代的剥掉，提供方回整份、原因写 `epoch-changed`。页面照旧带着游标重订，一行不改。
 */
function taggedTopic(
  implementation: TopicImplementation<TopicSpec>,
  tag: string,
): TopicImplementation<TopicSpec> {
  return async (args, request, sink) => {
    const { cursor } = request;
    const isThisGeneration = cursor !== undefined && cursor.epoch.startsWith(tag);
    const inner: Cursor | undefined = isThisGeneration
      ? { ...cursor, epoch: cursor.epoch.slice(tag.length) }
      : undefined;
    const taggedSink: TopicSink<TopicSpec> = {
      push: (event, position) =>
        sink.push(event, position === undefined ? undefined : positionWith(tag, position)),
      refresh: (event) => sink.refresh(event),
      reset: () => sink.reset(),
    };
    const subscription = await implementation(args, { ...request, cursor: inner }, taggedSink);
    const { opening } = subscription;
    const isCursorStripped = cursor !== undefined && !isThisGeneration;
    return {
      opening: {
        ...opening,
        ...(opening.position === undefined
          ? {}
          : { position: positionWith(tag, opening.position) }),
        ...(isCursorStripped ? { reason: 'epoch-changed' as const } : {}),
      },
      dispose: () => subscription.dispose(),
    };
  };
}

function bindingOf(
  contract: ServiceContract,
  implementation: ServiceImplementation<ServiceContract>,
  tag: string,
): ServiceBinding {
  const topics = Object.fromEntries(
    Object.entries(implementation.topics).map(([name, topic]) => {
      const isSourceSequenced = contract.topics[name]?.sequence === 'source';
      return [name, isSourceSequenced ? taggedTopic(topic, tag) : topic];
    }),
  );
  return { contract, implementation: { methods: implementation.methods, topics } };
}

/**
 * 一个插件服务在 host 上的门面槽（需求 0252，设计第 5.2、5.3 节）：注册时按提供方产物清单里的契约描述建好、常驻服务表，
 * 提供方起来时挂上实现、停了摘下，门面不变。状态：挂着实现、能力有 → `online`；挂着、能力没有 → `unavailable`；
 * 提供方在起 → `starting`；在换代 → `updating`；别的 → `offline`。「第一次调用就叫醒提供方」骨架不做（0252 出入第 4 条）。
 */
export class ServiceSlot {
  readonly providerId: PluginId;
  private readonly hub: RemoteHub;
  private readonly hostEpoch: string;
  private readonly registered: RegisteredService;
  private description: ServiceContractDescription;
  private attachment: Attachment | undefined;
  private isStarting = false;
  private isUpdating = false;

  constructor(
    hub: RemoteHub,
    parts: {
      readonly providerId: PluginId;
      readonly description: ServiceContractDescription;
      readonly hostEpoch: string;
    },
  ) {
    this.hub = hub;
    this.providerId = parts.providerId;
    this.description = parts.description;
    this.hostEpoch = parts.hostEpoch;
    this.registered = hub.add({
      name: parts.description.name,
      binding: undefined,
      status: { state: 'offline', reason: NOT_RUNNING },
    });
  }

  get name(): string {
    return this.description.name;
  }

  /** 契约描述：版本、`allow`、方法的风险和 `requiresGesture`、话题的序号来源。 */
  get contract(): ServiceContractDescription {
    return this.description;
  }

  /** 换了一代的提供方重新登记：描述换成新的，挂着的实现、状态不动。 */
  redescribe(description: ServiceContractDescription): void {
    this.description = description;
  }

  /**
   * 第 `generation` 代的提供方挂上实现；回摘掉它的函数（插件停了时由调用方的 fiber 调）。
   * @throws 契约不是这个服务、版本跟清单写的不一样，或者已经挂着实现时
   */
  attach(
    contract: ServiceContract,
    implementation: ServiceImplementation<ServiceContract>,
    parts: { readonly generation: number; readonly capability: CapabilityReport | undefined },
  ): Attachment {
    if (contract.version !== this.description.version) {
      throw new Error(
        `服务 ${this.name} 的契约版本是 ${contract.version}，清单里写的是 ${this.description.version}`,
      );
    }
    if (this.attachment !== undefined) {
      throw new Error(`服务 ${this.name} 已经挂着实现了`);
    }
    const tag = [this.hostEpoch, this.providerId, String(parts.generation), ''].join(
      EPOCH_SEPARATOR,
    );
    const attachment: Attachment = {
      binding: bindingOf(contract, implementation, tag),
      capability: parts.capability ?? AVAILABLE,
    };
    this.attachment = attachment;
    this.isStarting = false;
    this.isUpdating = false;
    this.refresh();
    return attachment;
  }

  /** 挂着的这一份报能力变了；不是现在挂着的那份不理。 */
  setCapability(attachment: Attachment, report: CapabilityReport): void {
    if (this.attachment !== attachment) {
      return;
    }
    attachment.capability = report;
    this.refresh();
  }

  /** 摘掉这一份；不是现在挂着的那份（新一代已经挂上了）不理。 */
  detach(attachment: Attachment): void {
    if (this.attachment !== attachment) {
      return;
    }
    this.attachment = undefined;
    this.refresh();
  }

  /** 提供方正在起：没挂着实现时报 `starting`；换代中照旧报 `updating`，新一代挂上前一直是它（设计第 5.3 节）。 */
  markStarting(): void {
    this.isStarting = true;
    this.refresh();
  }

  /** 提供方这一次起完了（起好、没起来）：不再算在起、在换代；起好却没挂实现的、没起来的回到 `offline`。 */
  markSettled(): void {
    this.isStarting = false;
    this.isUpdating = false;
    this.refresh();
  }

  /**
   * 提供方要换代：挂着实现或者正在起的，报 `updating`，直到新一代挂上；订阅照「不可用」关掉（设计第 5.3 节）。
   * 旧的一代没在跑的不报：没人会再把它叫起来（首调触发留到以后，0252 出入第 4 条），一直报 `updating` 使用方会干等。
   */
  markUpdating(): void {
    const isRunning = this.attachment !== undefined || this.isStarting;
    if (!isRunning) {
      return;
    }
    this.isUpdating = true;
    this.refresh();
  }

  /** 提供方撤掉了（不再登记）：从服务表里拿掉。 */
  remove(): void {
    this.hub.remove(this.registered);
  }

  private refresh(): void {
    this.hub.update(this.registered, {
      binding: this.attachment?.binding,
      status: this.statusNow(),
    });
  }

  private statusNow(): ServiceStatus {
    const { attachment } = this;
    if (this.isUpdating) {
      return { state: 'updating', version: this.description.version };
    }
    if (attachment === undefined && this.isStarting) {
      return { state: 'starting' };
    }
    if (attachment === undefined) {
      return { state: 'offline', reason: NOT_RUNNING };
    }
    if (!attachment.capability.available) {
      return { state: 'unavailable', reason: attachment.capability.reason };
    }
    return { state: 'online', version: attachment.binding.contract.version };
  }
}
