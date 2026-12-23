/** What the change request service tells its readers. */
import type { ChangeRequestSnapshot, ForgeActionFailure, ForgeFailure } from '@deepseek-ai/dsh-experimental-forge/types'

/**
 * Why nothing is known of a change request: what kept the code host from answering, such as `tool-missing` without `gh` or
 * `glab` and `unauthenticated` without a sign-in, or `unserved` for an address no code host here answers for.
 */
export type UnreadReason = ForgeFailure['code'] | 'unserved'

/** One change request as it stands, or why that is not known. */
export type ChangeRequestFrame =
  | {
    readonly kind: 'read'
    readonly snapshot: ChangeRequestSnapshot
    /** Epoch milliseconds of the read. */
    readonly readAt: number
  }
  | { readonly kind: 'unread'; readonly reason: UnreadReason }

/** What became of a merge or a rerun. */
export type ActionOutcome =
  | { readonly done: true }
  | {
    readonly done: false
    /**
     * `stale`: the change request has other commits than the user saw. `unknown`: no answer came, so it may have happened
     * and the next read tells. `unserved` as in {@link UnreadReason}.
     */
    readonly reason: ForgeActionFailure['code'] | 'unserved'
    /** The code host's own words. */
    readonly message: string
  }

/** One open remark of a reviewer on the changed files. */
export interface ReviewRemark {
  /** Login, or null for an account that no longer exists. */
  readonly author: string | null
  /** Path in the repository. */
  readonly path: string
  /** Line in the file as it is now; null once the lines changed or for a remark on the whole file. */
  readonly line: number | null
  /** Markdown as it was written. It is not trusted. */
  readonly text: string
  /** Address of the remark, or null when the code host gives none. */
  readonly url: string | null
}

/** The open remarks of one commit, or why they are not known. */
export type RemarksRead =
  | { readonly kind: 'read'; readonly remarks: readonly ReviewRemark[]; /** There are more than were read. */ readonly truncated: boolean }
  | { readonly kind: 'unread'; readonly reason: UnreadReason }
