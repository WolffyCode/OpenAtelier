import type { JsonValue, StateSnapshot } from '@openatelier/protocol';
import {
  readStoredState,
  type StateDefinition,
  type StateReading,
  type StoredState,
} from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { remoteErrorOf } from '../fs/fs-errors.ts';
import { describeError, messageOf } from '../remote/errors.ts';
import type { StateFiles } from './state-files.ts';

/**
 * 改一份状态：在队里跑，看着现在的样子（存着的 JSON 和 revision），交回要写的新值（已经按声明校验过的 JSON）。
 * 抛错的话什么都不写，错误交给调用方。
 */
export type StateChange = (current: StateSnapshot) => JsonValue;

/** 建一份状态的条目要的东西。 */
export interface StateEntryOptions {
  readonly definition: StateDefinition;
  /** 是哪一份：`<插件 id>/<状态名>`，写进 effect 的标签。 */
  readonly id: string;
  /** 状态文件的绝对路径。 */
  readonly file: string;
  readonly files: StateFiles;
  readonly logger: Logger;
}

const JSON_INDENT = 2;
const FIRST_REVISION = 1;
const EMPTY_TEXT = '';

function isSameSnapshot(first: StateSnapshot, second: StateSnapshot): boolean {
  return (
    first.revision === second.revision &&
    JSON.stringify(first.value) === JSON.stringify(second.value)
  );
}

// 给插件用的值不放在这里：那是由声明按存着的 JSON 解析出来的（sdk 的 parseStateJson）
function snapshotOf({ json, revision }: StateReading): StateSnapshot {
  return { value: json, revision };
}

/**
 * host 上的一份状态（需求 0110）：登记时读文件，记着现在存着的 JSON 和 revision；改排成一队，一次做一件；写成功了才
 * 换掉内存里的、才通知。不盯外部的改动：文件只在登记时读一次，之后以内存里的为准。
 */
export class StateEntry {
  /** 是哪一份：`<插件 id>/<状态名>`。 */
  readonly id: string;
  private readonly options: StateEntryOptions;
  private readonly listeners = new Set<() => void>();
  private current: StateSnapshot;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: StateEntryOptions) {
    this.options = options;
    this.id = options.id;
    const neverStored = readStoredState(options.definition, undefined, () => undefined);
    this.current = snapshotOf(neverStored);
  }

  /** 这一份是按哪份声明登记的。 */
  definition(): StateDefinition {
    return this.options.definition;
  }

  /** 状态的名字。 */
  name(): string {
    return this.options.definition.name;
  }

  /** 现在的样子，报给客户端的：存着的原样 JSON 和 revision。 */
  snapshot(): StateSnapshot {
    return this.current;
  }

  /** 值或者 revision 变了就调 `listener`；返回取消的函数，可以调多次。 */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 读文件。没有文件就是没存过；读不了、不是合法的 JSON、版本跟声明不一样、值不合声明的，都记一条日志、用默认值，
   * 文件不动。
   */
  async load(): Promise<void> {
    const read = await this.options.files.read(this.options.file);
    if (read.kind === 'unreadable') {
      this.warn(`读不了（${read.detail}），先用默认值`);
      return;
    }
    const stored = read.text === EMPTY_TEXT ? undefined : this.parse(read.text);
    const reading = readStoredState(this.options.definition, stored, (reason) => this.warn(reason));
    this.replace(snapshotOf(reading));
  }

  /**
   * 排队改这一份，回写完的样子。
   * @throws `change` 抛的错原样交出去；写不了时系统错误翻成协议的错误码（没权限 `PERMISSION_DENIED`），别的原样抛
   */
  change(change: StateChange): Promise<StateSnapshot> {
    return this.enqueue(async () => {
      const value = change(this.current);
      const revision = this.current.revision + FIRST_REVISION;
      const record: StoredState = {
        version: this.options.definition.version,
        revision,
        value,
      };
      await this.write(record);
      this.replace({ value, revision });
      return this.snapshot();
    });
  }

  /** 等排着的改动都做完（出过错的也算做完）。 */
  settle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  private warn(reason: string): void {
    const { file, logger } = this.options;
    logger.warn('%s', `${file} ${reason}`);
  }

  // 空文件就是没存过；别的解析不了当读不懂，交上去的当没存过：revision 当 0、值用默认
  private parse(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch (error) {
      this.warn(`不是合法的 JSON（${messageOf(error)}），先用默认值`);
      return undefined;
    }
  }

  private async write(record: StoredState): Promise<void> {
    try {
      await this.options.files.write(
        this.options.file,
        `${JSON.stringify(record, null, JSON_INDENT)}\n`,
        (message) => this.options.logger.warn('%s', message),
      );
    } catch (error) {
      throw remoteErrorOf(error, this.options.file);
    }
  }

  private replace(next: StateSnapshot): void {
    if (isSameSnapshot(this.current, next)) {
      return;
    }
    this.current = next;
    this.listeners.forEach((listener) => this.notifySafely(listener));
  }

  // 一个监听抛错只影响它自己：这时候文件已经写了，不能让它把这一次改动报成失败，后面的监听也照常收到
  private notifySafely(listener: () => void): void {
    try {
      listener();
    } catch (error) {
      // 错误要先变成文字：cordis 的 logger 把多出来的 Error 参数转成 JSON，日志里只剩一个 {}
      this.options.logger.error('状态 %s 的监听出错了：%s', this.id, describeError(error));
    }
  }

  private enqueue(task: () => Promise<StateSnapshot>): Promise<StateSnapshot> {
    const finished = this.queue.then(task);
    // 这一次的错误交给调用方，不挡后面排着的
    this.queue = finished.catch(() => undefined);
    return finished;
  }
}
