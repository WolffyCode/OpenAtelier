import { RemoteError, type BackgroundWorkState } from '@openatelier/sdk';
import type { EnginePort } from '../client/engine-port.ts';
import type { EngineWatch } from '../client/engine-watchers.ts';
import type { EngineBackgroundWorkItem } from '../translate/engine-shapes.ts';
import { toBackgroundWorkItem } from '../translate/records.ts';

/** 订后台任务的一方：每次变了收一份新的整份。 */
export type BackgroundWorkSubscriber = (state: BackgroundWorkState) => void;

/** 后台任务那一份靠外面给的两样东西。 */
export interface BackgroundWorkBoardOptions {
  /** 没停成时往哪记引擎给的原因（引擎的错误文字不往外送）。 */
  readonly log: (message: string, details: Record<string, unknown>) => void;
  /**
   * 引擎手里有没有这个对话的后台任务清单：对话快照上带着后台任务的个数就是有。没有时向引擎要清单会报错
   * （照内部引擎 0.19.1 的 `readAgentBackgroundWork`）；引擎自己推的时候把这种情况当成空的。
   */
  readonly hasInventory: (agentId: string) => boolean;
}

function toState(items: readonly EngineBackgroundWorkItem[]): BackgroundWorkState {
  return { items: items.map(toBackgroundWorkItem) };
}

/**
 * 各对话的后台任务在 host 里的那一份。引擎的推送整个会话只有一条，所有对话的都从这里来，每次给的是那个对话的整份；
 * 它没有开场，所以某个对话还没推过时，第一次有人订、有人要停，先向引擎要一次它现在的整份——引擎手里还没有这个
 * 对话的清单时不要，当成空的，等它有了自己会推。引擎给的原始项（带着停它用的凭据）只留在这里。
 */
export class BackgroundWorkBoard {
  private readonly items = new Map<string, readonly EngineBackgroundWorkItem[]>();
  private readonly subscribers = new Map<string, Set<BackgroundWorkSubscriber>>();
  private readonly port: EnginePort;
  private readonly options: BackgroundWorkBoardOptions;

  constructor(port: EnginePort, options: BackgroundWorkBoardOptions) {
    this.port = port;
    this.options = options;
  }

  /** 向引擎订后台任务的推送；会话开始时订一次。 */
  watch(): EngineWatch {
    return this.port.watchBackgroundWork((agentId, items) => this.receive(agentId, items));
  }

  /** 加一个订阅方，返回这个对话现在的整份；之后的变化推给它。 */
  async subscribe(
    agentId: string,
    subscriber: BackgroundWorkSubscriber,
  ): Promise<BackgroundWorkState> {
    const items = await this.itemsOf(agentId);
    const subscribers = this.subscribers.get(agentId) ?? new Set();
    subscribers.add(subscriber);
    this.subscribers.set(agentId, subscribers);
    return toState(items);
  }

  /** 去掉一个订阅方。 */
  unsubscribe(agentId: string, subscriber: BackgroundWorkSubscriber): void {
    const subscribers = this.subscribers.get(agentId);
    subscribers?.delete(subscriber);
    if (subscribers?.size === 0) {
      this.subscribers.delete(agentId);
    }
  }

  /**
   * 停一件后台任务。
   * @throws `RemoteError`：没有这一项（`NOT_FOUND`），这一项不能停、引擎没停成（`CONFLICT`）
   */
  async stop(agentId: string, itemId: string): Promise<void> {
    const item = (await this.itemsOf(agentId)).find((each) => each.id === itemId);
    if (item === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `没有这件后台任务：${itemId}` });
    }
    const canStop = item.canStop === true && item.stopToken !== undefined;
    if (!canStop) {
      throw new RemoteError({ code: 'CONFLICT', message: `这件后台任务不能停：${itemId}` });
    }
    try {
      await this.port.stopBackgroundWork(agentId, item);
    } catch (error) {
      this.options.log('引擎没停成这件后台任务', { agentId, itemId, error: String(error) });
      throw new RemoteError({ code: 'CONFLICT', message: `这件后台任务没停成：${itemId}` });
    }
  }

  // 推送来过就用推送的（它总是最新的整份）；没来过、引擎手里有清单就问它一次。问的这段时间里推送到了，以推送的为准
  private async itemsOf(agentId: string): Promise<readonly EngineBackgroundWorkItem[]> {
    const known = this.items.get(agentId);
    if (known !== undefined) {
      return known;
    }
    if (!this.options.hasInventory(agentId)) {
      return [];
    }
    const listed = await this.port.listBackgroundWork(agentId);
    const pushedMeanwhile = this.items.get(agentId);
    if (pushedMeanwhile !== undefined) {
      return pushedMeanwhile;
    }
    this.items.set(agentId, listed);
    return listed;
  }

  private receive(agentId: string, items: readonly EngineBackgroundWorkItem[]): void {
    this.items.set(agentId, items);
    const state = toState(items);
    for (const subscriber of this.subscribers.get(agentId) ?? []) {
      subscriber(state);
    }
  }
}
