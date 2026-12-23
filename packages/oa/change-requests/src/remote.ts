/** Follow, merge and rerun change requests through the code hosts of `ctx.forge`. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-experimental-forge'
import type {
  ChangeRequestRef, ChangeRequestUpdate, ForgeActionFailure, ForgeReviewThread, MergeMethod,
} from '@deepseek-ai/dsh-experimental-forge/types'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ActionOutcome, ChangeRequestFrame, RemarksRead, ReviewRemark } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaChangeRequests: ChangeRequests
  }
}

/** A reader who comes back sooner than this sees the last read; later, a new one is made at once. */
const FRESH_MS = 10_000

const UNSERVED = { done: false, reason: 'unserved', message: 'No code host here serves this address' } as const

function frameOf(update: ChangeRequestUpdate): ChangeRequestFrame {
  if ('failure' in update) return { kind: 'unread', reason: update.failure.code }
  return { kind: 'read', snapshot: update.snapshot, readAt: update.fetchedAt }
}

function remarkOf(thread: ForgeReviewThread): ReviewRemark[] {
  const first = thread.comments[0]
  // A pending comment is the user's own draft, which its reviewer has not said yet.
  if (thread.resolved || first === undefined || first.pending) return []
  return [{
    author: first.author?.login ?? null,
    path: thread.path,
    line: thread.current?.endLine ?? null,
    text: first.body,
    url: first.url,
  }]
}

/**
 * Change requests by the address of their page. No call names a Session, so only the owner of the Host reaches them:
 * they use the code host sign-ins of `gh` and `glab` on this machine.
 */
export class ChangeRequests extends TypertRemoteService {
  private readonly home: Context
  private readonly lifetime = new AbortController()

  constructor(ctx: Context) {
    super(ctx, 'oaChangeRequests')
    this.home = ctx
    ctx.effect(() => () => { this.lifetime.abort() }, 'oaChangeRequests: end the readers')
  }

  /**
   * Follow one change request: how it stands, then every change. It is read again on its own, more often while checks run,
   * and after a merge or a rerun.
   * @param url - address of its page.
   * @param signal - ends the reading.
   * @returns frames, each complete; the latest replaces the ones a slow reader missed.
   */
  @Remote({ mode: 'stream' })
  async *follow(url: string, signal: AbortSignal): AsyncIterable<ChangeRequestFrame> {
    const ended = AbortSignal.any([signal, this.lifetime.signal])
    let pending: ChangeRequestFrame | undefined
    let wake = Promise.withResolvers<void>()
    const publish = (frame: ChangeRequestFrame): void => {
      pending = frame
      wake.resolve()
    }
    let unwatch: (() => void) | undefined
    const watch = (): void => {
      if (unwatch !== undefined) return
      const ref = this.home.forge.changeRequestFromUrl(url)
      if (ref === undefined) {
        publish({ kind: 'unread', reason: 'unserved' })
        return
      }
      const latest = this.home.forge.latest(ref)
      if (latest !== undefined) publish(frameOf(latest))
      unwatch = this.home.forge.watch(ref, (update) => { publish(frameOf(update)) }, { maxAgeMs: FRESH_MS })
    }
    // The hosts `glab` is signed in to are known only a while after the start.
    const unlisten = this.home.on('forge/providers-changed', watch)
    const end = (): void => { wake.resolve() }
    ended.addEventListener('abort', end, { once: true })
    try {
      watch()
      while (!ended.aborted) {
        if (pending === undefined) {
          await wake.promise
          wake = Promise.withResolvers<void>()
          continue
        }
        const frame = pending
        pending = undefined
        yield frame
      }
    } finally {
      ended.removeEventListener('abort', end)
      unlisten()
      unwatch?.()
    }
  }

  /**
   * Merge a change request the user confirmed, as long as it has the commits the user saw. The code host checks that in
   * the same step as the merge.
   * @param url - address of its page.
   * @param method - how its commits enter the base branch.
   * @param headSha - its last commit as the user saw it.
   * @param signal - ends the call; the code host may have merged by then.
   * @returns whether it is merged, or why not.
   */
  @Remote
  async merge(url: string, method: MergeMethod, headSha: string, signal: AbortSignal): Promise<ActionOutcome> {
    return this.act(url, signal, ref => this.home.forge.merge(ref, { method, headSha }, signal))
  }

  /**
   * Run the failed checks of a change request again, as long as it has the commits the user saw. The code hosts take all
   * failed checks at once.
   * @param url - address of its page.
   * @param headSha - its last commit as the user saw it.
   * @param signal - ends the call.
   * @returns whether they run again, or why not.
   */
  @Remote
  async rerunFailedChecks(url: string, headSha: string, signal: AbortSignal): Promise<ActionOutcome> {
    return this.act(url, signal, ref => this.home.forge.rerunChecks(ref, { headSha }, signal))
  }

  /**
   * Read what reviewers said about the changed files and nobody resolved yet.
   * @param url - address of the page.
   * @param headSha - the last commit as the user saw it, which the lines are given for.
   * @param signal - ends the read.
   * @returns the remarks in the code host's order, or why they are not known.
   */
  @Remote
  async remarks(url: string, headSha: string, signal: AbortSignal): Promise<RemarksRead> {
    const ref = this.home.forge.changeRequestFromUrl(url)
    if (ref === undefined) return { kind: 'unread', reason: 'unserved' }
    const review = await this.home.forge.readReview(ref, headSha, signal)
    if ('code' in review) return { kind: 'unread', reason: review.code }
    return { kind: 'read', remarks: review.threads.flatMap(remarkOf), truncated: review.truncated }
  }

  private async act(
    url: string, signal: AbortSignal, action: (ref: ChangeRequestRef) => Promise<ForgeActionFailure | undefined>,
  ): Promise<ActionOutcome> {
    signal.throwIfAborted()
    const ref = this.home.forge.changeRequestFromUrl(url)
    if (ref === undefined) return UNSERVED
    try {
      const failure = await action(ref)
      return failure === undefined ? { done: true } : { done: false, reason: failure.code, message: failure.message }
    } catch (error) {
      if (signal.aborted) throw error
      this.home.logger.warn('No answer from the code host', error)
      return { done: false, reason: 'unknown', message: error instanceof Error ? error.message : String(error) }
    }
  }
}
