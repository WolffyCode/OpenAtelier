/**
 * 方法对照表的订阅那一半：引擎的对话列表、条目流、排队三种订阅。这里把引擎推来的消息按白名单解析，交给调用方的
 * 回调。连接断了不在这里恢复：运行时换一个新客户端连回去，对话服务的会话整个重建、全部重订（见 `engine-runtime.ts`）。
 */
import { z } from '@openatelier/sdk';
import {
  engineAgentSchema,
  engineBackgroundWorkItemSchema,
  engineRetirementSchema,
  engineStreamPayloadSchema,
  engineSubagentSchema,
  engineTimelineEventSchema,
  engineTurnCompletedSchema,
  engineWorkspaceSchema,
  type EngineAgent,
  type EngineBackgroundWorkItem,
  type EngineMetric,
  type EngineRetirement,
  type EngineSubagent,
  type EngineWorkspace,
} from '../translate/engine-shapes.ts';
import type { EngineClient } from '../runtime/engine-runtime.ts';

/** 一个订阅：等它第一次建好，放手时调 `release`。 */
export interface EngineWatch {
  readonly ready: Promise<void>;
  release(): Promise<void>;
}

/** 对话列表的回调。`snapshot` 是整份，来了就整个换掉。 */
export interface AgentListListener {
  /** 整份对话；`isComplete` 说这一页是不是就是全部（引擎一页最多 200 个，多了还有下一页）。 */
  snapshot(agents: readonly EngineAgent[], isComplete: boolean): void;
  upsert(agent: EngineAgent): void;
  remove(agentId: string): void;
}

const agentListSnapshotSchema = z.object({
  entries: z.array(z.object({ agent: engineAgentSchema })),
  // 引擎说还有没有下一页；没给的当还有，不拿它当全部
  pageInfo: z.object({ hasMore: z.boolean() }).optional(),
});

const agentUpdateSchema = z.object({
  type: z.literal('agent_update'),
  payload: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('upsert'), agent: engineAgentSchema }),
    z.object({ kind: z.literal('remove'), agentId: z.string() }),
  ]),
});

/**
 * `fetch_agents_request` 带订阅、加 `agent_update` 推送：订全部对话，含已归档的（各订阅方要不要已归档的，
 * 在 host 的镜像里按引擎同样的「是否归档」过滤）。我们的引擎里只有 host 建的对话，内部 agent 不公开。
 * 一页最多 200 个，主链路够用；以后对话多了再翻页。
 */
export function watchAgents(client: EngineClient, listener: AgentListListener): EngineWatch {
  const subscription = client.observeAgents({
    filter: { includeArchived: true },
    page: { limit: AGENT_PAGE_LIMIT },
  });
  subscription.subscribe({
    snapshot: (snapshot) => {
      const { entries, pageInfo } = agentListSnapshotSchema.parse(snapshot);
      listener.snapshot(
        entries.map((entry) => entry.agent),
        pageInfo?.hasMore === false,
      );
    },
    update: (message) => {
      const update = agentUpdateSchema.safeParse(message);
      if (!update.success) {
        return;
      }
      if (update.data.payload.kind === 'upsert') {
        listener.upsert(update.data.payload.agent);
        return;
      }
      listener.remove(update.data.payload.agentId);
    },
  });
  return { ready: subscription.ready.then(() => undefined), release: () => subscription.release() };
}

const AGENT_PAGE_LIMIT = 200;

/** 工作区列表的回调，跟对话列表一样：`snapshot` 是整份。 */
export interface WorkspaceListListener {
  snapshot(workspaces: readonly EngineWorkspace[]): void;
  upsert(workspace: EngineWorkspace): void;
  remove(workspaceId: string): void;
}

const workspaceListSnapshotSchema = z.object({ entries: z.array(engineWorkspaceSchema) });

const workspaceUpdateSchema = z.object({
  type: z.literal('workspace_update'),
  payload: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('upsert'), workspace: engineWorkspaceSchema }),
    z.object({ kind: z.literal('remove'), id: z.string() }),
  ]),
});

/** `fetch_workspaces_request` 带订阅、加 `workspace_update` 推送。引擎不能按 id 过滤，由我们过滤。 */
export function watchWorkspaces(
  client: EngineClient,
  listener: WorkspaceListListener,
): EngineWatch {
  const subscription = client.observeWorkspaces({ page: { limit: AGENT_PAGE_LIMIT } });
  subscription.subscribe({
    snapshot: (snapshot) => {
      listener.snapshot(workspaceListSnapshotSchema.parse(snapshot).entries);
    },
    update: (message) => {
      const update = workspaceUpdateSchema.safeParse(message);
      if (!update.success) {
        return;
      }
      if (update.data.payload.kind === 'upsert') {
        listener.upsert(update.data.payload.workspace);
        return;
      }
      listener.remove(update.data.payload.id);
    },
  });
  return { ready: subscription.ready.then(() => undefined), release: () => subscription.release() };
}

/** 条目流推来的一行原始条目。 */
export interface EngineStreamRow {
  readonly epoch: string;
  readonly seq: number;
  readonly timestamp: string;
  readonly provider: string;
  readonly turnId: string | undefined;
  readonly item: unknown;
  /** 这一行带着的回合统计（引擎补发挂了统计的行时才有）。 */
  readonly turnMetrics?: readonly EngineMetric[] | undefined;
}

/** 条目流推来的一次退役（撤回了对话）：它的 epoch，和引擎的退役本身。 */
export interface EngineStreamRetirement extends EngineRetirement {
  readonly epoch: string;
}

/** 一轮跑完时引擎给的统计：哪一轮、一组排好的显示字。 */
export interface EngineTurnStats {
  readonly turnId: string | undefined;
  readonly metrics: readonly EngineMetric[];
}

/**
 * 条目流的回调：
 * - `row`：一行新的原始条目，带它的 epoch 和 seq；
 * - `turnCompleted`：一轮跑完了，带着这一轮的统计（没有统计的回合不调）；
 * - `rewound`：撤回了对话，一些条目离开了对话（epoch 不变，它自己占一个 seq）；
 * - `restored`：断线后订阅恢复了，中间可能漏了，调用方自己按游标补（引擎的约定：补缺口归消费方）；
 * - `replaced`：引擎换了这条历史（epoch 变了），调用方整段重来；
 * - `failed`：订阅出错不再推送。
 */
export interface TimelineListener {
  row(row: EngineStreamRow): void;
  turnCompleted(stats: EngineTurnStats): void;
  rewound(retirement: EngineStreamRetirement): void;
  restored(): void;
  replaced(): void;
  failed(message: string): void;
}

const timelineMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('agent_stream'), payload: engineStreamPayloadSchema }),
  z.object({ type: z.literal('agent.timeline.replacement') }),
  z.object({
    type: z.literal('agent.timeline.rewind'),
    payload: engineRetirementSchema.extend({ epoch: z.string() }),
  }),
  z.object({ type: z.literal('agent.timeline.subscription_restored') }),
  z.object({ type: z.literal('agent.timeline.error'), payload: z.object({ error: z.string() }) }),
]);

function toStreamRow(
  payload: z.output<typeof engineStreamPayloadSchema>,
): EngineStreamRow | undefined {
  const event = engineTimelineEventSchema.safeParse(payload.event);
  if (!event.success || payload.seq === undefined || payload.epoch === undefined) {
    return undefined;
  }
  return {
    epoch: payload.epoch,
    seq: payload.seq,
    timestamp: payload.timestamp,
    provider: event.data.provider,
    turnId: event.data.turnId,
    item: event.data.item,
    turnMetrics: event.data.turnMetrics,
  };
}

// 条目流推送里我们读两种事件：新的一行，和回合跑完（带统计的才往下交）
function dispatchStreamEvent(
  payload: z.output<typeof engineStreamPayloadSchema>,
  listener: TimelineListener,
): void {
  const row = toStreamRow(payload);
  if (row !== undefined) {
    listener.row(row);
    return;
  }
  const completed = engineTurnCompletedSchema.safeParse(payload.event);
  const metrics = completed.success ? (completed.data.metrics ?? []) : [];
  if (completed.success && metrics.length > 0) {
    listener.turnCompleted({ turnId: completed.data.turnId, metrics });
  }
}

function dispatchTimelineMessage(
  message: z.output<typeof timelineMessageSchema>,
  listener: TimelineListener,
) {
  switch (message.type) {
    case 'agent_stream':
      dispatchStreamEvent(message.payload, listener);
      return;
    case 'agent.timeline.subscription_restored':
      listener.restored();
      return;
    case 'agent.timeline.rewind':
      listener.rewound(message.payload);
      return;
    case 'agent.timeline.replacement':
      listener.replaced();
      return;
    case 'agent.timeline.error':
      listener.failed(message.payload.error);
      return;
  }
}

/** 条目流的订阅（`agent.timeline.set_subscription` 加 `agent_stream`）：只推之后的，拉历史另调。 */
export function watchTimeline(
  client: EngineClient,
  agentId: string,
  listener: TimelineListener,
): EngineWatch {
  const subscription = client.subscribeAgentTimeline(agentId, (message: unknown) => {
    const parsed = timelineMessageSchema.safeParse(message);
    if (parsed.success) {
      dispatchTimelineMessage(parsed.data, listener);
    }
  });
  return { ready: subscription.ready, release: () => subscription.release() };
}

/** 后台任务的回调：某个对话的后台任务变了，给它的整份。 */
export type BackgroundWorkListener = (
  agentId: string,
  items: readonly EngineBackgroundWorkItem[],
) => void;

const backgroundWorkUpdateSchema = z.object({
  type: z.literal('agent.background_work.update'),
  payload: z.object({ agentId: z.string(), items: z.array(engineBackgroundWorkItemSchema) }),
});

/**
 * 后台任务的推送（会话事件 `agent.background_work.update`）：整个引擎会话订一次，所有对话的都从这里来，
 * 每次给的是那个对话的整份。它没有开场，某个对话现在有什么要另调 `listAgentBackgroundWork`。
 */
export function watchBackgroundWork(
  client: EngineClient,
  listener: BackgroundWorkListener,
): EngineWatch {
  const subscription = client.observeAgentBackgroundWork();
  subscription.subscribe({
    // 订会话事件的回复里没有数据
    snapshot: () => undefined,
    update: (message) => {
      const update = backgroundWorkUpdateSchema.safeParse(message);
      if (update.success) {
        listener(update.data.payload.agentId, update.data.payload.items);
      }
    },
  });
  return { ready: subscription.ready.then(() => undefined), release: () => subscription.release() };
}

/** 子 agent 的一行过程是哪个对话的哪个子 agent 的。 */
export interface EngineSubagentRef {
  readonly parentAgentId: string;
  readonly subagentId: string;
}

/**
 * 子 agent 的回调：`upsert` 新增或变了一个，`remove` 一个离开了（起它的工具调用被撤回），`row` 是某个子 agent
 * 自己的过程里新的一行（带它自己的 epoch 和 seq）。
 */
export interface SubagentListener {
  upsert(subagent: EngineSubagent): void;
  remove(ref: EngineSubagentRef): void;
  row(ref: EngineSubagentRef, row: EngineStreamRow): void;
}

const subagentRefShape = { parentAgentId: z.string(), subagentId: z.string() };

const subagentUpdateSchema = z.object({
  type: z.literal('agent.provider_subagents.update'),
  payload: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('upsert'), subagent: engineSubagentSchema }),
    z.object({ kind: z.literal('remove'), ...subagentRefShape }),
    z.object({
      kind: z.literal('timeline'),
      ...subagentRefShape,
      provider: z.string(),
      item: z.unknown(),
      timestamp: z.string(),
      seq: z.number().int().nonnegative(),
      epoch: z.string(),
    }),
  ]),
});

function dispatchSubagentUpdate(
  update: z.output<typeof subagentUpdateSchema>['payload'],
  listener: SubagentListener,
): void {
  if (update.kind === 'upsert') {
    listener.upsert(update.subagent);
    return;
  }
  const ref = { parentAgentId: update.parentAgentId, subagentId: update.subagentId };
  if (update.kind === 'remove') {
    listener.remove(ref);
    return;
  }
  listener.row(ref, {
    epoch: update.epoch,
    seq: update.seq,
    timestamp: update.timestamp,
    provider: update.provider,
    turnId: undefined,
    item: update.item,
  });
}

/**
 * 子 agent 的推送（会话事件 `agent.provider_subagents.update`）：整个会话订一次，所有对话的子 agent 和它们的
 * 过程都从这里来。它没有开场，某个对话现在有哪些子 agent 要另调 `listProviderSubagents`。
 */
export function watchSubagents(client: EngineClient, listener: SubagentListener): EngineWatch {
  const subscription = client.observeEvents(['agent.provider_subagents.update']);
  subscription.subscribe({
    // 订会话事件的回复里没有数据
    snapshot: () => undefined,
    update: (message) => {
      const update = subagentUpdateSchema.safeParse(message);
      if (update.success) {
        dispatchSubagentUpdate(update.data.payload, listener);
      }
    },
  });
  return { ready: subscription.ready.then(() => undefined), release: () => subscription.release() };
}

/** 排队的回调：每次变了给一份整份（原始的每一项交给翻译层按白名单解析）。 */
export type QueueListener = (isHeld: boolean, items: readonly unknown[]) => void;

/** 排队的同步集合（引擎的 `agentQueue` 存储）：有数据了、或者变了，就把整份交给回调。 */
export function watchQueue(
  client: EngineClient,
  agentId: string,
  listener: QueueListener,
): EngineWatch {
  const store = client.agentQueue(agentId);
  const deliver = () => {
    const data = store.getSnapshot().data;
    if (data !== null) {
      listener(data.meta.held, data.items);
    }
  };
  const unsubscribe = store.subscribe(deliver);
  const ready = store.read().then(deliver);
  return {
    ready,
    release: async () => {
      unsubscribe();
    },
  };
}
