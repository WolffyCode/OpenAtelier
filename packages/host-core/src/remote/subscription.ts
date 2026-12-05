import type { Cursor, HostFrame, ProtocolError, TopicSpec } from '@openatelier/protocol';
import type { SourcePosition, TopicOpening, TopicSink, TopicSubscription } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { prettifyError } from 'zod';
import { describeError, errorFromImplementation, INTERNAL_ERROR } from './errors.ts';
import { EventSequencer, type SequencedEvent } from './event-sequencer.ts';
import type { ResolvedTopic } from './remote-hub.ts';

/** `sub.open` 帧。 */
export type SubOpenFrame = Extract<HostFrame, { t: 'sub.open' }>;
/** `sub.event` 帧。 */
type SubEventFrame = Extract<HostFrame, { t: 'sub.event' }>;

/** 一条订阅往它所在的连接上发东西的出口。 */
interface SubscriptionChannel {
  /** 发 `sub.open`、`sub.reset`、`sub.closed`。 */
  send(frame: HostFrame): void;
  /** 发一条增量；返回 `false` 表示这条订阅的积压超了，这条没发。 */
  sendEvent(frame: SubEventFrame): boolean;
  /** 丢掉这条订阅还排在队列里的增量。 */
  discardEvents(): void;
  /** 订阅结束了，从连接的订阅表里拿掉它。 */
  ended(): void;
}

/** 建一条订阅要知道的。 */
export interface SubscriptionOptions {
  readonly id: string;
  readonly topic: ResolvedTopic;
  readonly hostEpoch: string;
  readonly channel: SubscriptionChannel;
  readonly logger: Logger;
}

// host 编号的话题没法按游标补，一律回整份；原因按客户端带来的游标写
function hostOpeningReason(
  cursor: Cursor | undefined,
  hostEpoch: string,
): NonNullable<SubOpenFrame['reason']> {
  if (cursor === undefined) {
    return 'no-cursor';
  }
  return cursor.epoch === hostEpoch ? 'cursor-expired' : 'epoch-changed';
}

/**
 * 一个客户端的一条订阅：调话题实现拿开场，把实现推的增量编好号发出去，结束时调实现的 `dispose()`（只调一次）。
 * 结束的情形：退订、断线、host 停止、服务不可用、积压超限、实现调 `sink.reset()`、实现没守契约。
 */
export class HostSubscription {
  readonly serviceName: string;
  readonly sink: TopicSink<TopicSpec>;
  private readonly options: SubscriptionOptions;
  private readonly sequencer: EventSequencer;
  private handle: TopicSubscription<TopicSpec> | undefined;
  private isEnded = false;

  constructor(options: SubscriptionOptions) {
    this.options = options;
    this.serviceName = options.topic.service.contract.name;
    this.sequencer = new EventSequencer(options.topic.spec.sequence);
    this.sink = {
      push: (event, position) => this.push(event, position),
      reset: () => this.reset(),
    };
  }

  /** 调话题实现拿开场；开场回来之前就被撤了，等它回来立刻调 `dispose()`。 */
  async start(args: unknown, cursor: Cursor | undefined): Promise<void> {
    const { spec, implementation } = this.options.topic;
    // host 编号的游标对实现没有意义
    const request = { cursor: spec.sequence === 'host' ? undefined : cursor };
    let handle: TopicSubscription<TopicSpec>;
    try {
      handle = await implementation(args, request, this.sink);
    } catch (error) {
      const what = `订阅 ${this.serviceName} 的话题`;
      this.close(errorFromImplementation(error, { logger: this.options.logger, what }));
      return;
    }
    this.handle = handle;
    if (this.isEnded) {
      this.disposeHandle();
      return;
    }
    this.open(handle.opening, cursor);
  }

  /** 带着错误结束：发 `sub.closed`。 */
  close(error: ProtocolError): void {
    if (this.isEnded) {
      return;
    }
    this.options.channel.send({ t: 'sub.closed', id: this.options.id, error });
    this.end();
  }

  /** 不发任何帧地结束（退订、断线、host 停止）。 */
  end(): void {
    if (this.isEnded) {
      return;
    }
    this.isEnded = true;
    this.options.channel.ended();
    this.disposeHandle();
  }

  private open(opening: TopicOpening<TopicSpec>, cursor: Cursor | undefined): void {
    let frame: SubOpenFrame;
    try {
      frame = this.openingFrame(opening, cursor);
    } catch (error) {
      this.closeForBrokenContract(error);
      return;
    }
    this.options.channel.send(frame);
    for (const event of this.sequencer.start({ epoch: frame.epoch, seq: frame.seq })) {
      if (!this.deliver(event)) {
        return;
      }
    }
  }

  private openingFrame(opening: TopicOpening<TopicSpec>, cursor: Cursor | undefined): SubOpenFrame {
    const { spec } = this.options.topic;
    const { id, hostEpoch } = this.options;
    const data = spec.snapshot.safeParse(opening.data);
    if (!data.success) {
      throw new Error(`开场数据不合 schema：${prettifyError(data.error)}`);
    }
    if (spec.sequence === 'host') {
      if (opening.mode !== 'snapshot') {
        throw new Error('host 编号的话题开场只能是整份');
      }
      const reason = hostOpeningReason(cursor, hostEpoch);
      return {
        t: 'sub.open',
        id,
        epoch: hostEpoch,
        seq: 0,
        mode: 'snapshot',
        reason,
        data: data.data,
      };
    }
    if (opening.position === undefined) {
      throw new Error('序号来源是 source 的话题，开场要给位置');
    }
    const { epoch, seq } = opening.position;
    const frame: SubOpenFrame = {
      t: 'sub.open',
      id,
      epoch,
      seq,
      mode: opening.mode,
      data: data.data,
    };
    return opening.reason === undefined ? frame : { ...frame, reason: opening.reason };
  }

  private push(event: unknown, position: SourcePosition | undefined): void {
    if (this.isEnded) {
      return;
    }
    const parsed = this.options.topic.spec.event.safeParse(event);
    if (!parsed.success) {
      this.closeForBrokenContract(new Error(`增量不合 schema：${prettifyError(parsed.error)}`));
      return;
    }
    let sequenced: SequencedEvent | undefined;
    try {
      sequenced = this.sequencer.accept(parsed.data, position);
    } catch (error) {
      this.closeForBrokenContract(error);
      return;
    }
    if (sequenced !== undefined) {
      this.deliver(sequenced);
    }
  }

  private deliver(event: SequencedEvent): boolean {
    const { id, channel } = this.options;
    const isQueued = channel.sendEvent({ t: 'sub.event', id, ...event });
    if (isQueued) {
      return true;
    }
    channel.discardEvents();
    channel.send({ t: 'sub.reset', id, reason: 'overflow' });
    this.end();
    return false;
  }

  private reset(): void {
    if (this.isEnded) {
      return;
    }
    this.options.channel.send({ t: 'sub.reset', id: this.options.id, reason: 'epoch-changed' });
    this.end();
  }

  private closeForBrokenContract(error: unknown): void {
    const what = `${this.serviceName} 的话题实现没守契约`;
    this.options.logger.error('%s：%s', what, describeError(error));
    this.close(INTERNAL_ERROR);
  }

  private disposeHandle(): void {
    const handle = this.handle;
    this.handle = undefined;
    if (handle === undefined) {
      return;
    }
    try {
      handle.dispose();
    } catch (error) {
      this.options.logger.error('撤 %s 的订阅时出错：%s', this.serviceName, describeError(error));
    }
  }
}
