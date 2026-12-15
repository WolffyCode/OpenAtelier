/** A generation owns only the probes that its provider can observe. */
const discoveryGraceMs = 60_000
const exitMarginMs = 5_000
/** Upstream discovery grace plus a margin for the probe to exit. */
export const protectionMs = discoveryGraceMs + exitMarginMs

/** Monotonic exit protection for overlapping discovery operations. */
export class ProbeWindow {
  private readonly inflight = new Set<string>()
  private lastFinished = -Infinity

  constructor(private needsBaseline: boolean) {}

  /** @param key Logical configuration, directory and sequence.
   * @param phase Observed transition, including explicit refresh completion.
   */
  record(key: string, phase: 'start' | 'finish'): void {
    if (phase === 'start') {
      this.inflight.add(key)
      return
    }
    if (this.inflight.delete(key) || this.needsBaseline) {
      this.needsBaseline = false
      this.lastFinished = performance.now()
    }
  }

  get remaining(): number {
    if (this.needsBaseline || this.inflight.size) {
      return Infinity
    }
    return Math.max(0, this.lastFinished + protectionMs - performance.now())
  }
}
