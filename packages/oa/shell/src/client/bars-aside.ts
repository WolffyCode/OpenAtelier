/**
 * The bars set aside while something fills the whole window (卡片实现规格 7, owner 2026-12-19: 放大就是完全全屏). It is
 * kept nowhere: the canvas's 隐藏边栏 and what the bars take stay as they are, and once released the bars come back as
 * they were.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarsAsideService } from '../contract.ts'

/** Who holds the bars aside now; the bars are aside while anyone does. */
export class BarsAside implements BarsAsideService {
  /** Whether the bars are aside now. */
  readonly isAside: HostObservable<boolean>
  private holders = 0
  private readonly listeners = new Set<() => void>()

  constructor() {
    this.isAside = {
      getSnapshot: () => this.holders > 0,
      subscribe: (listener) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    }
  }

  setAside(): () => void {
    this.hold(1)
    let isReleased = false
    return () => {
      if (isReleased) return
      isReleased = true
      this.hold(-1)
    }
  }

  private hold(change: number): void {
    const wasAside = this.holders > 0
    this.holders += change
    if (wasAside === this.holders > 0) return
    for (const listener of this.listeners) listener()
  }
}
