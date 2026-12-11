/** 池里的一份：没有订阅方了就可以关。 */
export interface PooledFeed {
  readonly isIdle: boolean;
  close(): Promise<void>;
}

/** 池怎么开一份、怎么认是不是同一份。 */
export interface FeedPoolOptions<Target, Feed> {
  open(target: Target): Promise<Feed>;
  /** 同一个东西给出同一个字符串。 */
  keyOf(target: Target): string;
}

/**
 * 共用的订阅（对话的条目流、排队，子 agent 的过程）：同一个东西同时只有一份，几个人同时来要也只开一次；
 * 最后一个订阅方走了就关掉，不让引擎为没人看的一直推。
 */
export class FeedPool<Target, Feed extends PooledFeed> {
  private readonly feeds = new Map<string, Promise<Feed>>();
  private readonly options: FeedPoolOptions<Target, Feed>;

  constructor(options: FeedPoolOptions<Target, Feed>) {
    this.options = options;
  }

  /** 拿到它的那一份，没有就开一份。开失败了不留在池里，下次再试。 */
  async acquire(target: Target): Promise<Feed> {
    const key = this.options.keyOf(target);
    const existing = this.feeds.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const opening = this.options.open(target);
    this.feeds.set(key, opening);
    try {
      return await opening;
    } catch (error) {
      this.feeds.delete(key);
      throw error;
    }
  }

  /** 订阅方走了以后调：没人订了就关掉这一份。 */
  async releaseIfIdle(target: Target): Promise<void> {
    const key = this.options.keyOf(target);
    const feed = await this.feeds.get(key);
    if (feed === undefined || !feed.isIdle) {
      return;
    }
    this.feeds.delete(key);
    await feed.close();
  }

  /** 全部关掉（引擎断开、插件卸载时）。 */
  async closeAll(): Promise<void> {
    const feeds = [...this.feeds.values()];
    this.feeds.clear();
    const settled = await Promise.allSettled(feeds);
    await Promise.all(
      settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value.close()] : [])),
    );
  }
}
