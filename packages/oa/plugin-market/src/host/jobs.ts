/**
 * Installations, updates and removals, one after the other in the order they were asked for. The queue belongs to the
 * Host, so it goes on when the settings are closed, and every window sees the same.
 * @module
 */
import type { PluginJob } from '../types.ts'
import { failureOf, StepCancelled } from './steps.ts'

/** What a running job tells. */
export interface JobSteps {
  /** Ends when the user cancels. */
  readonly signal: AbortSignal
  /** Go to a step; `percent` while downloading. */
  enter(phase: 'downloading' | 'checking' | 'installing' | 'removing', percent?: number): void
  /** From here on it cannot be cancelled. */
  commit(): void
}

/** What a job does. `approvesScripts` tells whether the user has agreed to the commands of the package. */
export type JobRun = (steps: JobSteps, approvesScripts: boolean) => Promise<void>

interface Entry {
  readonly run: JobRun
  readonly abort: AbortController
  readonly approvesScripts: boolean
  shown: PluginJob
}

/** The queue; at most one job per plugin. */
export class JobQueue {
  private readonly entries = new Map<string, Entry>()
  private isRunning = false
  private isClosed = false

  /** @param changed - called after every change of what {@link list} gives. */
  constructor(private readonly changed: () => void) {}

  /** @returns the jobs, failed ones included, in the order they were asked for. */
  list(): readonly PluginJob[] {
    return [...this.entries.values()].map(entry => entry.shown)
  }

  /**
   * Ask for a job. It takes the place of a failed one of the same plugin; while one is waiting or running, nothing happens.
   * @param id - the plugin.
   * @param kind - what is done.
   * @param run - does it.
   * @param approvesScripts - whether the user agreed to the package's commands.
   */
  add(id: string, kind: PluginJob['kind'], run: JobRun, approvesScripts = false): void {
    const before = this.entries.get(id)
    if (before !== undefined && before.shown.phase !== 'failed') return
    this.entries.delete(id)
    this.entries.set(id, { run, approvesScripts, abort: new AbortController(), shown: { id, kind, phase: 'queued', canCancel: true } })
    this.changed()
    void this.pump()
  }

  /**
   * Try a failed job again.
   * @param id - the plugin.
   * @param approvesScripts - whether the user agreed to the package's commands.
   */
  retry(id: string, approvesScripts: boolean): void {
    const entry = this.entries.get(id)
    if (entry?.shown.phase === 'failed') this.add(id, entry.shown.kind, entry.run, approvesScripts)
  }

  /** Give up a job that waits, runs or failed. @param id - the plugin. */
  cancel(id: string): void {
    const entry = this.entries.get(id)
    if (entry === undefined || !entry.shown.canCancel && entry.shown.phase !== 'failed') return
    const isAtWork = entry.shown.phase !== 'queued' && entry.shown.phase !== 'failed'
    if (isAtWork) {
      entry.abort.abort(new StepCancelled())
      return
    }
    this.entries.delete(id)
    this.changed()
  }

  /** End everything. */
  close(): void {
    this.isClosed = true
    for (const entry of this.entries.values()) entry.abort.abort(new StepCancelled())
  }

  private async pump(): Promise<void> {
    if (this.isRunning) return
    this.isRunning = true
    try {
      for (let next = this.next(); next !== undefined; next = this.next()) await this.perform(next)
    } finally {
      this.isRunning = false
    }
  }

  private next(): Entry | undefined {
    return this.isClosed ? undefined : [...this.entries.values()].find(entry => entry.shown.phase === 'queued')
  }

  private async perform(entry: Entry): Promise<void> {
    const { id, kind } = entry.shown
    const show = (shown: PluginJob): void => {
      entry.shown = shown
      this.changed()
    }
    const steps: JobSteps = {
      signal: entry.abort.signal,
      enter: (phase, percent) => { show({ id, kind, phase, canCancel: kind !== 'remove', ...percent === undefined ? {} : { percent } }) },
      commit: () => { show({ ...entry.shown, canCancel: false }) },
    }
    steps.enter(kind === 'remove' ? 'removing' : 'checking')
    try {
      await entry.run(steps, entry.approvesScripts)
      this.entries.delete(id)
      this.changed()
    } catch (error) {
      if (error instanceof StepCancelled || entry.abort.signal.aborted) {
        this.entries.delete(id)
        this.changed()
        return
      }
      const { failure, detail } = failureOf(error)
      show({ id, kind, phase: 'failed', canCancel: false, failure, detail })
    }
  }
}
