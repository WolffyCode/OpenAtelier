import type { ChatItem, Cursor, TimelinePage } from '@openatelier/sdk';
import type { EngineFetchInput, EnginePort } from '../client/engine-port.ts';
import type {
  EngineStreamRetirement,
  EngineStreamRow,
  EngineTurnStats,
  EngineWatch,
  TimelineListener,
} from '../client/engine-watchers.ts';
import { toChatItem } from '../translate/chat-item.ts';
import { engineItemSchema, type EngineTimelinePage } from '../translate/engine-shapes.ts';
import { TimelineProjection, type EngineRow } from '../translate/projection.ts';

/**
 * 订条目流的一方：`push` 收新增和原地更新的条目，每条在引擎条目流里有自己的位置；`refresh` 收补了回合统计的
 * 那一条，它不占新位置；`retire` 是撤回了对话，位置在 `fromSeq` 或之后的条目离开对话，它自己占一个位置；
 * 条目流没法接着推时收到 `reset`，自己带游标重订。
 */
export interface TimelineFeedSubscriber {
  push(item: ChatItem, position: Cursor): void;
  refresh(item: ChatItem): void;
  retire(fromSeq: number, position: Cursor): void;
  reset(): void;
}

/**
 * 一条条目流从引擎的哪里来：对话自己的，或者某个子 agent 的过程。两种的推送和拉历史走的是引擎不同的请求，
 * 合行、按游标补、多个客户端共用一份这些是同一套。
 */
export interface TimelineSource {
  /** 记日志时怎么称呼这条条目流。 */
  readonly label: Readonly<Record<string, string>>;
  /** 断线、跳号以后能不能按游标一行行补上。引擎只给合好的页的（子 agent 的过程）补不准，整段重来。 */
  readonly canCatchUp: boolean;
  watch(listener: TimelineListener): EngineWatch;
  fetch(input: EngineFetchInput): Promise<EngineTimelinePage>;
}

/** 一个对话自己的条目流。 */
export function agentTimelineSource(port: EnginePort, agentId: string): TimelineSource {
  return {
    label: { agentId },
    canCatchUp: true,
    watch: (listener) => port.watchTimeline(agentId, listener),
    fetch: (input) => port.fetchTimeline(agentId, input),
  };
}

/** 引擎条目流里占一个 seq 的一件事：新的一行，或者一次退役。 */
type StreamChange = EngineStreamRow | EngineStreamRetirement;

function isRetirement(change: StreamChange): change is EngineStreamRetirement {
  return 'retireFromSeq' in change;
}

/** 给一个订阅方的开场。 */
export interface TimelineOpening {
  readonly mode: 'snapshot' | 'changes';
  readonly reason?: 'epoch-changed' | 'cursor-expired';
  readonly page: TimelinePage;
  readonly position: Cursor;
}

/** 开场时取多少条（按整回合取，实际可能多一点）。照引擎的客户端打开对话时取的量。 */
const OPENING_PAGE_LIMIT = 40;
/** 补缺口时一次取多少条原始条目。 */
const CATCH_UP_PAGE_LIMIT = 200;

/** 条目流里出了认不出的东西：记下来，不让它弄坏整条流。 */
export type TimelineFeedLog = (message: string, details: Record<string, unknown>) => void;

function rowFromEntry(
  entry: EngineTimelinePage['entries'][number],
  log: TimelineFeedLog,
): EngineRow | undefined {
  const item = engineItemSchema.safeParse(entry.item);
  if (!item.success) {
    log('条目流里有认不出的条目，跳过', { seqStart: entry.seqStart, seqEnd: entry.seqEnd });
    return undefined;
  }
  return {
    item: item.data,
    provider: entry.provider,
    turnId: entry.turnId,
    timestamp: entry.timestamp,
    seqStart: entry.seqStart,
    seqEnd: entry.seqEnd,
    turnMetrics: entry.turnMetrics,
  };
}

/**
 * 一条条目流（一个对话的，或者一个子 agent 的过程）在 host 里的那一份：只向引擎订一次，所有客户端的订阅共用它。
 * 引擎那一侧订阅和拉历史是两个请求，这里拼成一个：先订阅（来的先攒着）、再拉最后一页、按 seq 去重接上；
 * 之后每来一行按引擎的规则合进投影，把受影响的那一条推给所有订阅方。断线恢复、seq 跳号时按游标补缺口。
 * 一轮跑完时引擎只给这一轮的统计、不说挂在哪一条上、也不给新的 seq，这里照引擎的规则找到那一条，挂上，
 * 按原地刷新推一次；带游标重订的订阅方，游标那个位置上或之后挂过统计的条目跟新增的一起补。
 * 撤回对话时引擎不换 epoch，记一次退役：这里把被撤掉的行拿掉、推给订阅方；带着退役之前的游标来订的，
 * 手里还有被撤掉的条目，回整份让它整段换掉。
 */
export class TimelineFeed {
  private readonly projection = new TimelineProjection();
  private readonly subscribers = new Set<TimelineFeedSubscriber>();
  private readonly source: TimelineSource;
  private readonly log: TimelineFeedLog;
  private epoch = '';
  private lastSeq = 0;
  // 最近一次退役的位置；没撤回过是 0
  private lastRetirementSeq = 0;
  private hasOlder = false;
  private watch: EngineWatch | undefined;
  // 引擎推来的行、断线恢复后的补缺口，都排进这一条链里一个一个处理，开场读到的永远是处理完的状态
  private chain: Promise<void> = Promise.resolve();
  private pending: StreamChange[] | undefined = [];

  private constructor(source: TimelineSource, log: TimelineFeedLog) {
    this.source = source;
    this.log = log;
  }

  /** 建好这条条目流：先订阅引擎，再拉最后一页接上。 */
  static async open(source: TimelineSource, log: TimelineFeedLog): Promise<TimelineFeed> {
    const feed = new TimelineFeed(source, log);
    feed.watch = source.watch({
      row: (row) => feed.receive(row),
      // 跟新来的行排在同一条链里：这一轮最后几行都合进来了才找它的尾巴
      turnCompleted: (stats) => feed.enqueue(async () => feed.stampTurn(stats)),
      rewound: (retirement) => feed.receive(retirement),
      restored: () => feed.enqueue(() => feed.catchUp()),
      replaced: () => feed.enqueue(async () => feed.resetAll()),
      failed: (message) => {
        log('条目流的订阅出错了', { ...source.label, message });
        feed.enqueue(async () => feed.resetAll());
      },
    });
    await feed.watch.ready;
    await feed.loadTail();
    return feed;
  }

  /** 还有没有订阅方。 */
  get isIdle(): boolean {
    return this.subscribers.size === 0;
  }

  /** 加一个订阅方，按它带来的游标算开场；之后的推送都比开场新。 */
  async subscribe(
    cursor: Cursor | undefined,
    subscriber: TimelineFeedSubscriber,
  ): Promise<TimelineOpening> {
    await this.chain;
    this.subscribers.add(subscriber);
    return this.openingFor(cursor);
  }

  /** 去掉一个订阅方。 */
  unsubscribe(subscriber: TimelineFeedSubscriber): void {
    this.subscribers.delete(subscriber);
  }

  /** 不再向引擎订这个对话。 */
  async close(): Promise<void> {
    this.subscribers.clear();
    await this.watch?.release();
  }

  private openingFor(cursor: Cursor | undefined): TimelineOpening {
    const position = { epoch: this.epoch, seq: this.lastSeq };
    const rows = this.projection.list();
    const windowStart = rows[0]?.seqStart ?? this.lastSeq + 1;
    if (cursor === undefined) {
      return { mode: 'snapshot', page: this.page(rows, false), position };
    }
    if (cursor.epoch !== this.epoch) {
      return { mode: 'snapshot', reason: 'epoch-changed', page: this.page(rows, true), position };
    }
    const isWithinWindow = cursor.seq + 1 >= windowStart && cursor.seq <= this.lastSeq;
    // 游标比最近一次退役还早：订阅方手里可能还有被撤掉的条目，补缺的那一段说不了「少了哪些」
    const isBeforeRetirement = cursor.seq < this.lastRetirementSeq;
    if (!isWithinWindow || isBeforeRetirement) {
      return { mode: 'snapshot', reason: 'cursor-expired', page: this.page(rows, true), position };
    }
    return {
      mode: 'changes',
      page: this.page(this.projection.rowsAfter(cursor.seq), false),
      position,
    };
  }

  private page(rows: readonly EngineRow[], isReset: boolean): TimelinePage {
    const items = rows.flatMap((row) => toChatItem(row, this.epoch, this.log) ?? []);
    const first = rows[0];
    return {
      epoch: this.epoch,
      items,
      start: first === undefined ? null : { epoch: this.epoch, seq: first.seqStart },
      end: rows.length === 0 ? null : { epoch: this.epoch, seq: this.lastSeq },
      hasOlder: this.hasOlder,
      hasNewer: false,
      reset: isReset,
    };
  }

  private async loadTail(): Promise<void> {
    const tail = await this.source.fetch({
      direction: 'tail',
      limit: OPENING_PAGE_LIMIT,
      projection: 'projected',
    });
    this.epoch = tail.epoch;
    this.hasOlder = tail.hasOlder;
    // 页里的条目已经是撤回之后的；页上带的退役只用来记位置
    this.lastRetirementSeq = Math.max(0, ...(tail.retirements ?? []).map((each) => each.seq));
    this.lastSeq = Math.max(tail.endCursor?.seq ?? 0, this.lastRetirementSeq);
    for (const entry of tail.entries) {
      const row = rowFromEntry(entry, this.log);
      if (row !== undefined) {
        this.projection.append(row);
      }
    }
    const waiting = this.pending ?? [];
    this.pending = undefined;
    for (const change of waiting) {
      this.enqueue(async () => this.apply(change));
    }
  }

  private receive(change: StreamChange): void {
    if (!this.holdWhileReloading(change)) {
      this.enqueue(async () => this.apply(change));
    }
  }

  private enqueue(step: () => Promise<void>): void {
    this.chain = this.chain.then(step).catch((error: unknown) => {
      this.log('条目流处理出错，让订阅方重订', { ...this.source.label, error: String(error) });
      this.resetAll();
    });
  }

  // 正在整段重来时这一件先攒着，等最后一页拉回来再按 seq 接上；返回是不是攒起来了
  private holdWhileReloading(change: StreamChange): boolean {
    if (this.pending === undefined) {
      return false;
    }
    this.pending.push(change);
    return true;
  }

  private async apply(change: StreamChange): Promise<void> {
    if (this.holdWhileReloading(change)) {
      return;
    }
    if (change.epoch !== this.epoch) {
      this.resetAll();
      return;
    }
    if (change.seq <= this.lastSeq) {
      return;
    }
    if (change.seq > this.lastSeq + 1) {
      await this.catchUp();
      // 补不上、整段重来了，这一件跟着攒起来；补上了、里面已经有它，就不用再应用
      if (this.holdWhileReloading(change) || change.seq <= this.lastSeq) {
        return;
      }
    }
    this.commit(change);
  }

  private commit(change: StreamChange): void {
    if (isRetirement(change)) {
      this.retire(change);
      return;
    }
    this.appendRow(change);
  }

  private retire(retirement: EngineStreamRetirement): void {
    this.projection.retire(retirement.retireFromSeq);
    this.lastSeq = retirement.seq;
    this.lastRetirementSeq = retirement.seq;
    const position = { epoch: this.epoch, seq: this.lastSeq };
    for (const subscriber of this.subscribers) {
      subscriber.retire(retirement.retireFromSeq, position);
    }
  }

  private appendRow(row: EngineStreamRow): void {
    this.lastSeq = row.seq;
    const item = engineItemSchema.safeParse(row.item);
    if (!item.success) {
      this.log('条目流里有认不出的条目，跳过', { ...this.source.label, seq: row.seq });
      return;
    }
    const merged = this.projection.append({
      item: item.data,
      provider: row.provider,
      turnId: row.turnId,
      timestamp: row.timestamp,
      seqStart: row.seq,
      seqEnd: row.seq,
      turnMetrics: row.turnMetrics,
    });
    this.publish(merged);
  }

  // 正在整段重来时投影是空的，找不到那一条、什么都不推：最后一页拉回来时，历史里那一条本来就带着统计
  private stampTurn(stats: EngineTurnStats): void {
    const stamped = this.projection.stampTurnMetrics(stats.metrics, {
      turnId: stats.turnId,
      atSeq: this.lastSeq,
    });
    const item = stamped === undefined ? undefined : toChatItem(stamped, this.epoch, this.log);
    if (item === undefined) {
      return;
    }
    for (const subscriber of this.subscribers) {
      subscriber.refresh(item);
    }
  }

  private publish(row: EngineRow): void {
    const item = toChatItem(row, this.epoch, this.log);
    if (item === undefined) {
      return;
    }
    const position = { epoch: this.epoch, seq: this.lastSeq };
    for (const subscriber of this.subscribers) {
      subscriber.push(item, position);
    }
  }

  // 断线恢复、seq 跳号：按游标拉之后的原始条目，一行行照常合进来；来源补不了的整段重来
  private async catchUp(): Promise<void> {
    if (!this.source.canCatchUp) {
      this.resetAll();
      return;
    }
    let hasNewer = true;
    while (hasNewer) {
      const page = await this.source.fetch({
        direction: 'after',
        cursor: { epoch: this.epoch, seq: this.lastSeq },
        limit: CATCH_UP_PAGE_LIMIT,
        projection: 'canonical',
      });
      if (page.reset || page.epoch !== this.epoch) {
        this.resetAll();
        return;
      }
      this.applyCatchUpPage(page);
      hasNewer = page.hasNewer && page.entries.length > 0;
    }
  }

  // 页里的行和退役各占各的 seq，按 seq 的先后一件件应用：订阅方收到的位置只能往前走
  private applyCatchUpPage(page: EngineTimelinePage): void {
    const rows: StreamChange[] = page.entries.map((entry) => ({
      epoch: page.epoch,
      seq: entry.seqStart,
      timestamp: entry.timestamp,
      provider: entry.provider,
      turnId: entry.turnId,
      item: entry.item,
      turnMetrics: entry.turnMetrics,
    }));
    const retirements = (page.retirements ?? []).map((each) => ({ epoch: page.epoch, ...each }));
    const changes = [...rows, ...retirements].toSorted((left, right) => left.seq - right.seq);
    for (const change of changes) {
      if (change.seq > this.lastSeq) {
        this.commit(change);
      }
    }
  }

  // 接不上了（epoch 换了、补不上）：通知所有订阅方重订，自己从头再拉一次最后一页
  private resetAll(): void {
    for (const subscriber of this.subscribers) {
      subscriber.reset();
    }
    this.subscribers.clear();
    this.projection.clear();
    this.pending = [];
    this.enqueue(() => this.loadTail());
  }
}
