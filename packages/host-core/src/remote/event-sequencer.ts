import type { TopicSequence } from '@openatelier/protocol';
import type { SourcePosition } from '@openatelier/sdk';

/** 一条要发出去的增量：`sub.event` 除了 `t`、`id` 的部分。 */
export interface SequencedEvent {
  readonly epoch: string;
  readonly prevSeq: number;
  readonly seq: number;
  readonly data: unknown;
}

interface PushedEvent {
  readonly data: unknown;
  readonly position: SourcePosition | undefined;
}

/**
 * 一条订阅的增量编号。照内部引擎同步集合的转发（`sync/handler.ts` 的 `createLiveRelay`）：实现先订阅来源、
 * 再取开场数据，取开场期间推来的事件先攒着；开场回来后，同一个 `epoch` 里 `seq` 不比已发的新的丢掉，
 * 其余按顺序发出，`prevSeq` 是这条订阅上一条的 `seq`。
 * 序号来源是 `host` 的话题由这里编号：开场是 0，之后每条加一。
 */
export class EventSequencer {
  private readonly sequence: TopicSequence;
  private buffered: PushedEvent[] | undefined = [];
  private epoch = '';
  private seq = 0;

  constructor(sequence: TopicSequence) {
    this.sequence = sequence;
  }

  /**
   * 收到实现推的一条。开场之前攒着、返回 `undefined`；之后返回要发的增量，重复的返回 `undefined`。
   * @throws 序号来源是 `source` 的话题没给位置时：实现没守契约
   */
  accept(data: unknown, position: SourcePosition | undefined): SequencedEvent | undefined {
    if (this.sequence === 'source' && position === undefined) {
      throw new Error('序号来源是 source 的话题，推事件时要给位置');
    }
    if (this.buffered !== undefined) {
      this.buffered.push({ data, position });
      return undefined;
    }
    return this.next({ data, position });
  }

  /** 开场发出去了：从开场的位置接着编号，返回开场之前攒着、比开场新的那些。 */
  start(opening: SourcePosition): SequencedEvent[] {
    this.epoch = opening.epoch;
    this.seq = opening.seq;
    const pending = this.buffered ?? [];
    this.buffered = undefined;
    return pending.flatMap((pushed) => this.next(pushed) ?? []);
  }

  private next(pushed: PushedEvent): SequencedEvent | undefined {
    const { position } = pushed;
    // host 编号的话题不看实现给的位置；source 话题缺位置在 accept 里就挡掉了
    if (this.sequence === 'host' || position === undefined) {
      return this.advance({ epoch: this.epoch, seq: this.seq + 1 }, pushed.data);
    }
    const isAlreadySent = position.epoch === this.epoch && position.seq <= this.seq;
    if (isAlreadySent) {
      return undefined;
    }
    return this.advance(position, pushed.data);
  }

  private advance(position: SourcePosition, data: unknown): SequencedEvent {
    const event = { epoch: position.epoch, prevSeq: this.seq, seq: position.seq, data };
    this.epoch = position.epoch;
    this.seq = position.seq;
    return event;
  }
}
