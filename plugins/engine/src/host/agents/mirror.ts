/** 镜像变化时通知订阅方：一项进了它的过滤范围或者变了，或者出了范围、不在了。 */
export interface MirrorSink<Item> {
  upsert(item: Item): void;
  remove(id: string): void;
}

interface MirrorSubscriber<Item> {
  readonly matches: (item: Item) => boolean;
  readonly sink: MirrorSink<Item>;
}

/**
 * 引擎里一个集合（对话、工作区）在 host 内存里的镜像：每台 host 只向引擎订一次，按订阅方各自的过滤条件
 * 分发增量。引擎重连后给的整份由 `replaceAll` 换进来，跟之前比出差别再推。
 */
export class Mirror<Item> {
  private readonly items = new Map<string, Item>();
  private readonly subscribers = new Set<MirrorSubscriber<Item>>();
  private readonly idOf: (item: Item) => string;

  constructor(idOf: (item: Item) => string) {
    this.idOf = idOf;
  }

  /** 按 id 取一项。 */
  get(id: string): Item | undefined {
    return this.items.get(id);
  }

  /** 全部项里符合条件的。 */
  filter(matches: (item: Item) => boolean): Item[] {
    return [...this.items.values()].filter(matches);
  }

  /** 订阅符合条件的项的变化；返回取消订阅的函数。 */
  subscribe(matches: (item: Item) => boolean, sink: MirrorSink<Item>): () => void {
    const subscriber = { matches, sink };
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  /** 新增或者更新一项。 */
  upsert(item: Item): void {
    const id = this.idOf(item);
    const previous = this.items.get(id);
    // 引擎重连后的整份里多数项没变，没变的不推
    const isUnchanged = previous !== undefined && JSON.stringify(previous) === JSON.stringify(item);
    if (isUnchanged) {
      return;
    }
    this.items.set(id, item);
    for (const { matches, sink } of this.subscribers) {
      if (matches(item)) {
        sink.upsert(item);
        continue;
      }
      if (previous !== undefined && matches(previous)) {
        sink.remove(id);
      }
    }
  }

  /** 去掉一项。 */
  remove(id: string): void {
    const previous = this.items.get(id);
    if (previous === undefined) {
      return;
    }
    this.items.delete(id);
    for (const { matches, sink } of this.subscribers) {
      if (matches(previous)) {
        sink.remove(id);
      }
    }
  }

  /** 换成一份新的整份：新的和变了的照 `upsert`，没了的照 `remove`。 */
  replaceAll(items: readonly Item[]): void {
    const nextIds = new Set(items.map(this.idOf));
    for (const id of this.items.keys()) {
      if (!nextIds.has(id)) {
        this.remove(id);
      }
    }
    for (const item of items) {
      this.upsert(item);
    }
  }
}
