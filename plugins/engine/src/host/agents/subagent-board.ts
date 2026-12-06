import type { SubagentEvent, SubagentList } from '@openatelier/sdk';
import type { EnginePort } from '../client/engine-port.ts';
import type {
  EngineStreamRow,
  EngineSubagentRef,
  EngineWatch,
  TimelineListener,
} from '../client/engine-watchers.ts';
import type { EngineSubagent } from '../translate/engine-shapes.ts';
import { toSubagent } from '../translate/records.ts';
import type { TimelineSource } from './timeline-feed.ts';

/** 订一个对话的子 agent 列表的一方：每次有新增、变化、离开的收一条。 */
export type SubagentSubscriber = (event: SubagentEvent) => void;

type SubagentChange =
  | { readonly kind: 'upsert'; readonly subagent: EngineSubagent }
  | { readonly kind: 'remove'; readonly subagentId: string };

function applyChange(list: Map<string, EngineSubagent>, change: SubagentChange): void {
  if (change.kind === 'upsert') {
    list.set(change.subagent.id, change.subagent);
    return;
  }
  list.delete(change.subagentId);
}

function toEvent(change: SubagentChange): SubagentEvent {
  if (change.kind === 'upsert') {
    return { kind: 'upsert', subagent: toSubagent(change.subagent) };
  }
  return { kind: 'remove', subagentId: change.subagentId };
}

function refKey(ref: EngineSubagentRef): string {
  return `${ref.parentAgentId}\n${ref.subagentId}`;
}

/**
 * 各对话里 CLI 自己起的子 agent 在 host 里的那一份。引擎的推送整个会话只有一条，所有对话的子 agent 和它们的过程都
 * 从这里来：列表的变化按对话分发给订了的，过程的一行行交给正在看那个子 agent 的条目流。
 * 列表只为有人订着的对话留：第一次有人订时向引擎要一次，要的这段时间里来的变化攒着、到了再补上；最后一个订阅方
 * 走了就扔掉，下次再要。
 */
export class SubagentBoard {
  private readonly lists = new Map<string, Promise<Map<string, EngineSubagent>>>();
  private readonly loading = new Map<string, SubagentChange[]>();
  private readonly loaded = new Map<string, Map<string, EngineSubagent>>();
  private readonly subscribers = new Map<string, Set<SubagentSubscriber>>();
  private readonly timelineListeners = new Map<string, TimelineListener>();
  private readonly port: EnginePort;

  constructor(port: EnginePort) {
    this.port = port;
  }

  /** 向引擎订子 agent 的推送；会话开始时订一次。 */
  watch(): EngineWatch {
    return this.port.watchSubagents({
      upsert: (subagent) => this.receive(subagent.parentAgentId, { kind: 'upsert', subagent }),
      remove: (ref) =>
        this.receive(ref.parentAgentId, { kind: 'remove', subagentId: ref.subagentId }),
      row: (ref, row) => this.receiveRow(ref, row),
    });
  }

  /** 加一个订阅方，返回这个对话现在的子 agent；之后的变化推给它。 */
  async subscribe(agentId: string, subscriber: SubagentSubscriber): Promise<SubagentList> {
    const subscribers = this.subscribers.get(agentId) ?? new Set();
    subscribers.add(subscriber);
    this.subscribers.set(agentId, subscribers);
    const list = await this.listOf(agentId);
    return { items: [...list.values()].map(toSubagent) };
  }

  /** 去掉一个订阅方；这个对话没人订了就扔掉它的列表。 */
  unsubscribe(agentId: string, subscriber: SubagentSubscriber): void {
    const subscribers = this.subscribers.get(agentId);
    subscribers?.delete(subscriber);
    if (subscribers?.size === 0) {
      this.subscribers.delete(agentId);
      this.lists.delete(agentId);
      this.loaded.delete(agentId);
    }
  }

  /** 这个对话里现在有没有这个子 agent（问引擎现在的列表）。 */
  async has(agentId: string, subagentId: string): Promise<boolean> {
    const listed = await this.port.listSubagents(agentId);
    return listed.some((subagent) => subagent.id === subagentId);
  }

  /**
   * 一个子 agent 的过程从哪来：一行行的推送经这里转给它，拉历史直接问引擎。引擎只给合好的页，按游标一行行补不准，
   * 所以接不上时整段重来。
   */
  timelineSource(ref: EngineSubagentRef): TimelineSource {
    const key = refKey(ref);
    return {
      label: { agentId: ref.parentAgentId, subagentId: ref.subagentId },
      canCatchUp: false,
      watch: (listener) => {
        this.timelineListeners.set(key, listener);
        return {
          ready: Promise.resolve(),
          release: async () => {
            this.timelineListeners.delete(key);
          },
        };
      },
      fetch: (input) => this.port.fetchSubagentTimeline(ref.parentAgentId, ref.subagentId, input),
    };
  }

  private listOf(agentId: string): Promise<Map<string, EngineSubagent>> {
    const existing = this.lists.get(agentId);
    if (existing !== undefined) {
      return existing;
    }
    const loading = this.load(agentId);
    this.lists.set(agentId, loading);
    loading.catch(() => this.lists.delete(agentId));
    return loading;
  }

  private async load(agentId: string): Promise<Map<string, EngineSubagent>> {
    const buffered: SubagentChange[] = [];
    this.loading.set(agentId, buffered);
    try {
      const listed = await this.port.listSubagents(agentId);
      const list = new Map(listed.map((subagent) => [subagent.id, subagent]));
      for (const change of buffered) {
        applyChange(list, change);
      }
      this.loaded.set(agentId, list);
      return list;
    } finally {
      this.loading.delete(agentId);
    }
  }

  private receive(agentId: string, change: SubagentChange): void {
    const buffered = this.loading.get(agentId);
    if (buffered !== undefined) {
      buffered.push(change);
      return;
    }
    const list = this.loaded.get(agentId);
    if (list === undefined) {
      return;
    }
    applyChange(list, change);
    const event = toEvent(change);
    for (const subscriber of this.subscribers.get(agentId) ?? []) {
      subscriber(event);
    }
  }

  private receiveRow(ref: EngineSubagentRef, row: EngineStreamRow): void {
    this.timelineListeners.get(refKey(ref))?.row(row);
  }
}
