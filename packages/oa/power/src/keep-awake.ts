/** Holds this computer awake while work runs, by looking again and again for as long as the user wants it. */
import type { ChildProcess } from 'node:child_process'

/** What the holder is told, asks and starts. */
export interface KeepAwakeOptions {
  /** Whether the user wants it now. */
  readonly isWanted: () => boolean
  /** Whether work runs; a rejection counts as work, so nothing is put to sleep by mistake. */
  readonly isBusy: () => Promise<boolean>
  /** Start the process that keeps the computer awake for as long as it lives. */
  readonly hold: () => ChildProcess
  readonly checkIntervalMs: number
  readonly warn: (message: string, error: unknown) => void
}

/** One hold on the computer at most: taken when work is seen, let go when none is. */
export class KeepAwake {
  private holder: ChildProcess | undefined
  private timer: NodeJS.Timeout | undefined
  /** Counts the rounds of looking, so an answer that comes after the user changed their mind is dropped. */
  private round = 0

  /** @param options - what to ask and how to hold. */
  constructor(private readonly options: KeepAwakeOptions) {}

  /** Look now, and from then on every interval while the user wants it. */
  refresh(): void {
    this.round += 1
    clearTimeout(this.timer)
    if (!this.options.isWanted()) {
      this.release()
      return
    }
    void this.look(this.round)
  }

  /** Let the computer sleep and look no more. */
  dispose(): void {
    this.round += 1
    clearTimeout(this.timer)
    this.release()
  }

  private async look(round: number): Promise<void> {
    const isBusy = await this.options.isBusy().catch((error: unknown) => {
      this.options.warn('cannot tell whether work runs; keeping the computer awake', error)
      return true
    })
    if (round !== this.round) return
    if (isBusy) this.take()
    else this.release()
    this.timer = setTimeout(() => { void this.look(round) }, this.options.checkIntervalMs)
    this.timer.unref()
  }

  private take(): void {
    if (this.holder !== undefined) return
    const holder = this.options.hold()
    this.holder = holder
    const forget = (): void => { if (this.holder === holder) this.holder = undefined }
    // The next look takes a new hold in place of one that ended on its own.
    holder.on('exit', forget)
    holder.on('error', (error) => {
      forget()
      this.options.warn('cannot keep the computer awake', error)
    })
  }

  private release(): void {
    const holder = this.holder
    this.holder = undefined
    holder?.kill()
  }
}
