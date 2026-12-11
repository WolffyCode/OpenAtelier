import type { HostTimers } from '../../timers.ts';

/** 只记下排了哪些计时器，测试按延迟手动触发；不带时钟。插件服务和后台部分的测试共用。 */
export class RecordingTimers implements HostTimers {
  private pending: { readonly callback: () => void; readonly delayMs: number }[] = [];

  now(): number {
    return 0;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const timer = { callback, delayMs };
    this.pending.push(timer);
    return () => {
      this.pending = this.pending.filter((each) => each !== timer);
    };
  }

  delays(): number[] {
    return this.pending.map((timer) => timer.delayMs);
  }

  fire(delayMs: number): void {
    const due = this.pending.filter((timer) => timer.delayMs === delayMs);
    this.pending = this.pending.filter((timer) => timer.delayMs !== delayMs);
    for (const timer of due) {
      timer.callback();
    }
  }
}
