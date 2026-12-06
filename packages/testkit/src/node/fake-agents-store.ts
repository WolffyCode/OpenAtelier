/** 订阅一张表时收到的变化：一行新增或变了（而且符合过滤条件），或者一行不在了（或者不再符合）。 */
export interface TableListener<Row extends { readonly id: string }> {
  upsert(row: Row): void;
  remove(id: Row['id']): void;
}

interface Watcher<Row extends { readonly id: string }> {
  readonly matches: (row: Row) => boolean;
  readonly listener: TableListener<Row>;
}

/**
 * 假 host 里的一张按 id 的表。订阅按过滤条件登记：表一变，对每个订阅算出该推 `upsert` 还是 `remove`——
 * 一行从符合变成不符合（比如对话归档了、订的是不带归档的那份）推 `remove`，跟内部引擎插件的过滤集合同一个意思。
 */
export class FilteredTable<Row extends { readonly id: string }> {
  private readonly rows = new Map<Row['id'], Row>();
  private readonly watchers = new Set<Watcher<Row>>();

  get(id: Row['id']): Row | undefined {
    return this.rows.get(id);
  }

  /** 符合条件的所有行，按放进来的先后。 */
  filter(matches: (row: Row) => boolean): Row[] {
    return [...this.rows.values()].filter(matches);
  }

  /** 放进一行（有同 id 的就换掉），通知订阅方。 */
  put(row: Row): void {
    const previous = this.rows.get(row.id);
    this.rows.set(row.id, row);
    for (const { matches, listener } of this.watchers) {
      const wasMatching = previous !== undefined && matches(previous);
      if (matches(row)) {
        listener.upsert(row);
      } else if (wasMatching) {
        listener.remove(row.id);
      }
    }
  }

  /** 删掉一行，通知原来看得到它的订阅方；没有这一行时什么都不做。 */
  delete(id: Row['id']): void {
    const previous = this.rows.get(id);
    if (previous === undefined) {
      return;
    }
    this.rows.delete(id);
    for (const { matches, listener } of this.watchers) {
      if (matches(previous)) {
        listener.remove(id);
      }
    }
  }

  /** 按条件订阅变化；返回退订的函数。 */
  subscribe(matches: (row: Row) => boolean, listener: TableListener<Row>): () => void {
    const watcher = { matches, listener };
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  }
}
