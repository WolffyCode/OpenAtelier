/**
 * Installations, updates and removals, one after the other in the order they were asked for. The queue belongs to the
 * Host, so it goes on when the settings are closed, and every window sees the same.
 * @module @openatelier/plugin-market/host/jobs
 */
import type { QueuedJob } from '../types.ts'
import { StepCancelled } from './steps.ts'

export { StepCancelled } from './steps.ts'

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

interface Entry<Job> {
  readonly run: JobRun
  readonly abort: AbortController
  readonly approvesScripts: boolean
  shown: Job
}

/** Says why a job ended, from what it threw. */
export type FailureOf<Failure extends string> = (error: unknown) => { readonly failure: Failure; readonly detail: string }

/** The queue; at most one job per plugin, or whatever else the ids name. */
export class JobQueue<Kind extends string, Failure extends string> {
  private readonly entries = new Map<string, Entry<QueuedJob<Kind, Failure>>>()
  private isRunning = false
  private isClosed = false

  /**
   * @param changed - called after every change of what {@link list} gives.
   * @param failureOf - says why a job ended.
   */
  constructor(private readonly changed: () => void, private readonly failureOf: FailureOf<Failure>) {}

  /**
   * List the jobs.
   * @returns the jobs, failed ones included, in the order they were asked for.
   */
  list(): readonly QueuedJob<Kind, Failure>[] {
    return [...this.entries.values()].map(entry => entry.shown)
  }

  /**
   * Ask for a job. It takes the place of a failed one of the same plugin; while one is waiting or running, nothing happens.
   * @param id - the plugin.
   * @param kind - what is done.
   * @param run - does it.
   * @param approvesScripts - whether the user agreed to the package's commands.
   */
  add(id: string, kind: Kind, run: JobRun, approvesScripts = false): void {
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

  /**
   * Give up a job that waits, runs or failed.
   * @param id - the plugin.
   */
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

  private next(): Entry<QueuedJob<Kind, Failure>> | undefined {
    return this.isClosed ? undefined : [...this.entries.values()].find(entry => entry.shown.phase === 'queued')
  }

  private async perform(entry: Entry<QueuedJob<Kind, Failure>>): Promise<void> {
    const { id, kind } = entry.shown
    const show = (shown: QueuedJob<Kind, Failure>): void => {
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
      const { failure, detail } = this.failureOf(error)
      show({ id, kind, phase: 'failed', canCancel: false, failure, detail })
    }
  }
}
