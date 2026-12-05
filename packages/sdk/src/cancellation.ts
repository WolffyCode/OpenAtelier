import type { CancelSignal } from './model.ts';

/** 一个可以取消的信号和取消它的方法。 */
export interface Cancellation {
  readonly signal: CancelSignal;
  /** 取消：通知所有监听者，之后再调什么都不做。不依赖 `this`，可以拆出来单独传。 */
  readonly cancel: () => void;
}

class CancellationSource implements CancelSignal {
  isCancelled = false;
  private readonly listeners = new Set<() => void>();

  onCancel(listener: () => void): () => void {
    if (this.isCancelled) {
      listener();
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  cancel(): void {
    if (this.isCancelled) {
      return;
    }
    this.isCancelled = true;
    this.listeners.forEach((listener) => listener());
    this.listeners.clear();
  }
}

/**
 * 建一个取消信号。核心代码要能在没有 DOM、没有 Node 的环境里跑，所以不用平台的 `AbortController`：模型实例销毁时取消
 * 它的命令、host 收到 `cancel` 帧时取消那次调用、客户端的调用方不要结果了，都用它。
 */
export function createCancellation(): Cancellation {
  const source = new CancellationSource();
  return { signal: source, cancel: () => source.cancel() };
}
