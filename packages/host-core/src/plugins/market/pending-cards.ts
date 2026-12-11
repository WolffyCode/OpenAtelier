import { RemoteError, type ConfirmCard, type PluginId } from '@openatelier/protocol';

/** 你在卡上点了确认：勾掉了哪几个（只能勾掉一起改过的）、卸载卡上勾没勾「同时移到废纸篓」。 */
export interface CardDecision {
  readonly unchecked: readonly PluginId[];
  readonly shouldTrashData: boolean;
}

/** `confirmCards` 话题的一条增量。 */
export interface CardChanges {
  readonly changed: readonly ConfirmCard[];
  readonly removed: readonly string[];
}

interface Pending {
  readonly card: ConfirmCard;
  /** 出卡时卡上这几个插件在 `installed.json` 里的样子：确认时变了就作废。 */
  readonly snapshot: string;
  readonly resolve: (decision: CardDecision) => void;
  readonly reject: (error: unknown) => void;
}

/**
 * 等你确认的卡（需求 0254，设计第 14.3、14.5 节）：出卡的一方等着你点确认；你点了、取消了、卡作废了都从这里撤掉，变了推给
 * `confirmCards` 话题。只在内存里，host 重启就没了（卡上的东西都在 `staging/`，启动时清）。
 */
export class PendingCards {
  private readonly pending = new Map<string, Pending>();
  private readonly listeners = new Set<(changes: CardChanges) => void>();

  /**
   * 出一张卡，等你确认。`signal` 取消时撤卡、抛 `CANCELED`。
   * @throws `CANCELED` 取消了；卡作废时（{@link reject}）抛那个原因
   */
  offer(card: ConfirmCard, snapshot: string, signal: AbortSignal): Promise<CardDecision> {
    const { promise, resolve, reject } = Promise.withResolvers<CardDecision>();
    const pending: Pending = { card, snapshot, resolve, reject };
    this.pending.set(card.id, pending);
    this.notify({ changed: [card], removed: [] });
    const onAbort = (): void => {
      this.settle(card.id, () =>
        reject(new RemoteError({ code: 'CANCELED', message: '操作取消了' })),
      );
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    return promise;
  }

  /** 这张卡和出卡时记下的样子；没有（点过了、取消了、作废了）是 undefined。 */
  get(cardId: string): { readonly card: ConfirmCard; readonly snapshot: string } | undefined {
    return this.pending.get(cardId);
  }

  /** 你点了确认：出卡的一方接着走。 */
  decide(cardId: string, decision: CardDecision): void {
    this.settle(cardId, (pending) => pending.resolve(decision));
  }

  /** 卡作废（情况变了）：出卡的一方收到这个原因。 */
  reject(cardId: string, reason: unknown): void {
    this.settle(cardId, (pending) => pending.reject(reason));
  }

  /** 现在等着的卡（`confirmCards` 话题的开场）。 */
  list(): ConfirmCard[] {
    return [...this.pending.values()].map(({ card }) => card);
  }

  /** 卡出了、撤了就调；回取消的函数。 */
  onChange(listener: (changes: CardChanges) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private settle(cardId: string, finish: (pending: Pending) => void): void {
    const pending = this.pending.get(cardId);
    if (pending === undefined) {
      return;
    }
    this.pending.delete(cardId);
    this.notify({ changed: [], removed: [cardId] });
    finish(pending);
  }

  private notify(changes: CardChanges): void {
    for (const listener of this.listeners) {
      listener(changes);
    }
  }
}
