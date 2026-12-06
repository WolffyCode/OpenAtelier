import type { ChatItem, Cursor, TimelinePage } from '@openatelier/sdk';
import type { EnginePort } from '../client/engine-port.ts';
import type { EngineStreamRow, EngineTurnStats, EngineWatch } from '../client/engine-watchers.ts';
import { toChatItem } from '../translate/chat-item.ts';
import { engineItemSchema, type EngineTimelinePage } from '../translate/engine-shapes.ts';
import { TimelineProjection, type EngineRow } from '../translate/projection.ts';

/**
 * 订条目流的一方：`push` 收新增和原地更新的条目，每条在引擎条目流里有自己的位置；`refresh` 收补了回合统计的
 * 那一条，它不占新位置；条目流没法接着推时收到 `reset`，自己带游标重订。
 */
export interface TimelineFeedSubscriber {
  push(item: ChatItem, position: Cursor): void;
  refresh(item: ChatItem): void;
  reset(): void;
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
 * 一个对话的条目流在 host 里的那一份：每个对话只向引擎订一次，所有客户端的订阅共用它。
 * 引擎那一侧订阅和拉历史是两个请求，这里拼成一个：先订阅（来的先攒着）、再拉最后一页、按 seq 去重接上；
 * 之后每来一行按引擎的规则合进投影，把受影响的那一条推给所有订阅方。断线恢复、seq 跳号时按游标补缺口。
 * 一轮跑完时引擎只给这一轮的统计、不说挂在哪一条上、也不给新的 seq，这里照引擎的规则找到那一条，挂上，
 * 按原地刷新推一次；带游标重订的订阅方，游标那个位置上或之后挂过统计的条目跟新增的一起补。
 */
export class TimelineFeed {
  private readonly projection = new TimelineProjection();
  private readonly subscribers = new Set<TimelineFeedSubscriber>();
  private readonly port: EnginePort;
  private readonly agentId: string;
  private readonly log: TimelineFeedLog;
  private epoch = '';
  private lastSeq = 0;
  private hasOlder = false;
  private watch: EngineWatch | undefined;
  // 引擎推来的行、断线恢复后的补缺口，都排进这一条链里一个一个处理，开场读到的永远是处理完的状态
  private chain: Promise<void> = Promise.resolve();
  private pendingRows: EngineStreamRow[] | undefined = [];

  private constructor(port: EnginePort, agentId: string, log: TimelineFeedLog) {
    this.port = port;
    this.agentId = agentId;
    this.log = log;
  }

  /** 建好这个对话的条目流：先订阅引擎，再拉最后一页接上。 */
  static async open(
    port: EnginePort,
    agentId: string,
    log: TimelineFeedLog,
  ): Promise<TimelineFeed> {
    const feed = new TimelineFeed(port, agentId, log);
    feed.watch = port.watchTimeline(agentId, {
      row: (row) => feed.receive(row),
      // 跟新来的行排在同一条链里：这一轮最后几行都合进来了才找它的尾巴
      turnCompleted: (stats) => feed.enqueue(async () => feed.stampTurn(stats)),
      restored: () => feed.enqueue(() => feed.catchUp()),
      replaced: () => feed.enqueue(async () => feed.resetAll()),
      failed: (message) => {
        log('条目流的订阅出错了', { agentId, message });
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
    const isBridgeable = cursor.seq + 1 >= windowStart && cursor.seq <= this.lastSeq;
    if (!isBridgeable) {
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
    const tail = await this.port.fetchTimeline(this.agentId, {
      direction: 'tail',
      limit: OPENING_PAGE_LIMIT,
      projection: 'projected',
    });
    this.epoch = tail.epoch;
    this.hasOlder = tail.hasOlder;
    this.lastSeq = tail.endCursor?.seq ?? 0;
    for (const entry of tail.entries) {
      const row = rowFromEntry(entry, this.log);
      if (row !== undefined) {
        this.projection.append(row);
      }
    }
    const waiting = this.pendingRows ?? [];
    this.pendingRows = undefined;
    for (const row of waiting) {
      this.enqueue(async () => this.apply(row));
    }
  }

  private receive(row: EngineStreamRow): void {
    if (this.pendingRows !== undefined) {
      this.pendingRows.push(row);
      return;
    }
    this.enqueue(async () => this.apply(row));
  }

  private enqueue(step: () => Promise<void>): void {
    this.chain = this.chain.then(step).catch((error: unknown) => {
      this.log('条目流处理出错，让订阅方重订', { agentId: this.agentId, error: String(error) });
      this.resetAll();
    });
  }

  private async apply(row: EngineStreamRow): Promise<void> {
    // 正在整段重来：先攒着，等最后一页拉回来再按 seq 接上
    if (this.pendingRows !== undefined) {
      this.pendingRows.push(row);
      return;
    }
    if (row.epoch !== this.epoch) {
      this.resetAll();
      return;
    }
    if (row.seq <= this.lastSeq) {
      return;
    }
    if (row.seq > this.lastSeq + 1) {
      await this.catchUp();
      if (row.seq <= this.lastSeq) {
        return;
      }
    }
    this.appendRow(row);
  }

  private appendRow(row: EngineStreamRow): void {
    this.lastSeq = row.seq;
    const item = engineItemSchema.safeParse(row.item);
    if (!item.success) {
      this.log('条目流里有认不出的条目，跳过', { agentId: this.agentId, seq: row.seq });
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

  // 断线恢复、seq 跳号：按游标拉之后的原始条目，一行行照常合进来
  private async catchUp(): Promise<void> {
    let hasNewer = true;
    while (hasNewer) {
      const page = await this.port.fetchTimeline(this.agentId, {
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

  private applyCatchUpPage(page: EngineTimelinePage): void {
    for (const entry of page.entries) {
      if (entry.seqStart <= this.lastSeq) {
        continue;
      }
      this.appendRow({
        epoch: page.epoch,
        seq: entry.seqStart,
        timestamp: entry.timestamp,
        provider: entry.provider,
        turnId: entry.turnId,
        item: entry.item,
        turnMetrics: entry.turnMetrics,
      });
    }
  }

  // 接不上了（epoch 换了、补不上）：通知所有订阅方重订，自己从头再拉一次最后一页
  private resetAll(): void {
    for (const subscriber of this.subscribers) {
      subscriber.reset();
    }
    this.subscribers.clear();
    this.projection.clear();
    this.pendingRows = [];
    this.enqueue(() => this.loadTail());
  }
}
