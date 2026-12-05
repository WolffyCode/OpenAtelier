/** 池里的一份：没有订阅方了就可以关。 */
export interface PooledFeed {
  readonly isIdle: boolean;
  close(): Promise<void>;
}

/**
 * 按对话 id 共用的订阅（条目流、排队）：同一个对话同时只有一份，几个人同时来要也只开一次；
 * 最后一个订阅方走了就关掉，不让引擎为没人看的对话一直推。
 */
export class FeedPool<Feed extends PooledFeed> {
  private readonly feeds = new Map<string, Promise<Feed>>();
  private readonly open: (agentId: string) => Promise<Feed>;

  constructor(open: (agentId: string) => Promise<Feed>) {
    this.open = open;
  }

  /** 拿到这个对话的那一份，没有就开一份。开失败了不留在池里，下次再试。 */
  async acquire(agentId: string): Promise<Feed> {
    const existing = this.feeds.get(agentId);
    if (existing !== undefined) {
      return existing;
    }
    const opening = this.open(agentId);
    this.feeds.set(agentId, opening);
    try {
      return await opening;
    } catch (error) {
      this.feeds.delete(agentId);
      throw error;
    }
  }

  /** 订阅方走了以后调：没人订了就关掉这一份。 */
  async releaseIfIdle(agentId: string): Promise<void> {
    const feed = await this.feeds.get(agentId);
    if (feed === undefined || !feed.isIdle) {
      return;
    }
    this.feeds.delete(agentId);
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
