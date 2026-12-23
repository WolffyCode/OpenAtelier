/** Approval card above the composer and optional correlated-detail contracts. */
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { DiffHunk } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ApprovalKey } from '../locales.ts'

/* jscpd:ignore-start -- Approval and Question intentionally own independent pending-settlement lifecycles. */
function settlePendingComposer(settle: () => void, failureMessage: string): Promise<void> {
  try {
    settle()
    return Promise.resolve()
  } catch (error) {
    return Promise.reject(error instanceof Error
      ? error
      : new Error(failureMessage, { cause: error }))
  }
}
/* jscpd:ignore-end */

declare module '@deepseek-ai/dsh-client-ui-session/client' {
  interface SessionPendingInteractionMap {
    /** Pending approval request. */
    approval: PendingApproval
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Approval prompt copy. */
    approval: ApprovalKey
  }

  interface SlotFactoryMap {
    /** Shared decision card; the caller owns authorization and persistence. */
    'conversation.approval.card': {
      scope: 'session'
      props: ApprovalCardInput
      locale: 'approval'
      children: { 'conversation.approval.detail': { kind: 'single'; scope: 'session' } }
    }
  }

  interface SlotMap {
    /** Optional detail for the Tool call correlated with an approval request. */
    'conversation.approval.detail': {
      kind: 'single'
      scope: 'session'
      owner: ApprovalDetailOwnerProps
    }
  }
}

/** Stable identity handed to an optional approval-detail renderer. */
export interface ApprovalDetailOwnerProps {
  /** Tool call correlated with the request. */
  callId: ToolCallId
}

/** A file or directory named on the approval card. */
export interface ApprovalLocation {
  /** What it is to the request, such as where the command runs. */
  readonly label: string
  readonly path: string
}

/** One way to allow a request: how far the approval reaches, or what holds after it. */
export interface ApprovalChoice {
  readonly id: string
  readonly label: string
  /** What it means, in words. */
  readonly detail?: string
  /** The rule that lets later requests through, shown character for character. */
  readonly rule?: string
  /** Asked once more before the request is allowed this way, such as when the agent asks for nothing afterwards. */
  readonly confirmation?: { readonly title: string; readonly detail: string }
  /** Chosen as the card opens in place of the first, such as what held before. */
  readonly isPreselected?: true
}

/** Client-visible fields of an approval request projected through Remote Events. */
export interface ApprovalPresentationRequest {
  /** Tool requesting the decision. */
  readonly toolName: string
  /** Tool call correlated with the request. */
  readonly callId?: ToolCallId
  /** Human-readable reason supplied by the requester. */
  readonly reason?: string
  /** Localized presentation copy; the audit reason remains unchanged. */
  readonly displayReason?: { readonly en: string; readonly [locale: string]: string }
  /** Scope or consequence of the decision, below the question. */
  readonly description?: string
  /**
   * What must be read before deciding, such as a key it gives away, one a line. It cannot be allowed before, and then with
   * the button only.
   */
  readonly caution?: string
  /** Command line asked about, for a request whose Tool call is not in the conversation. */
  readonly command?: string
  /** File or directory the decision is about, on a line of its own that keeps its last segment in sight. */
  readonly location?: ApprovalLocation
  /** Changes to files asked about, shown as the lines that go and come. */
  readonly changes?: DiffHunk[]
  /** Document asked about, such as a plan, drawn as Markdown. */
  readonly document?: string
  /** Show the complete document on the owning surface. */
  readonly onOpenDocument?: () => void
  /** Ways to allow it, the most cautious first and chosen until the user takes another. */
  readonly choices?: readonly ApprovalChoice[]
  /** What the user may write to go with a refusal; absent when the requester takes no words. */
  readonly noteLabel?: string
  /** Offer refusal alone, as an approval would allow something other than what is shown. */
  readonly rejectOnly?: boolean
  /** What allowing is called when it is not a single run. */
  readonly allowLabel?: string
  /** Cancellation projected from the Host waterfall. */
  readonly signal?: AbortSignal
}

/** `ctx.approvalRequests`: the approval card for a decision that does not come from this Host's Agent. */
export interface ApprovalRequests {
  /**
   * Ask above the Session's composer, as an Agent's own approval does.
   * @param sessionId - Session whose user decides.
   * @param request - what is asked; its signal withdraws the card.
   * @returns the user's answer; rejects with the signal's reason, or when the card's plugin goes away.
   */
  ask(sessionId: SessionId, request: ApprovalPresentationRequest): Promise<ApprovalAnswer>
}

/** What the user decided, and what came with it. */
export interface ApprovalAnswer {
  readonly decision: ApprovalDecision
  /** The way it was allowed, for a request with {@link ApprovalPresentationRequest.choices}. */
  readonly choiceId?: string
  /** What the user wrote to a refusal. */
  readonly note?: string
}

/** Decisions this interactive Client presentation can return. */
export type ApprovalDecision = 'allowed-once' | 'rejected'

let nextApprovalKey = 0

/** What a request shows besides its reason. */
type ApprovalPresentation = Omit<ApprovalPresentationRequest, 'toolName' | 'callId' | 'reason' | 'displayReason' | 'signal'>

function presentationOf(request: ApprovalPresentationRequest): ApprovalPresentation {
  const { toolName: _toolName, callId: _callId, reason: _reason, displayReason: _displayReason, signal: _signal, ...presentation } = request
  return presentation
}

/** Domain discriminator literal carried by {@link PendingApproval.kind}. */
export type ApprovalInteractionKind = 'approval'

/** One answerable Client presentation of a pending Host waterfall. */
export class PendingApproval {
  /** Domain discriminator used by Session pending-interaction consumers. */
  readonly kind: 'approval'
  /** Opaque render identity and one-shot remount axis. */
  readonly key: string
  /** Whether it comes with a caution or with changes to files, which have to be read before it is allowed. */
  readonly needsRoom: boolean
  /** Tool requesting the decision. */
  readonly toolName: string
  /** Correlated Tool call, when supplied by the asker. */
  readonly callId: ToolCallId | undefined
  /** Human-readable reason supplied by the asker. */
  readonly reason: string | undefined
  /** Localized presentation copy, when supplied by the asker. */
  readonly displayReason: ApprovalPresentationRequest['displayReason']
  /** What the asker says about the request besides its reason. */
  readonly presentation: ApprovalPresentation
  /** Result returned by the Remote Event listener to the Host waterfall. */
  readonly result: Promise<ApprovalDecision>

  readonly #resolve: (outcome: ApprovalDecision) => void
  readonly #reject: (reason: unknown) => void
  readonly #signal: AbortSignal | undefined
  readonly #onAbort: (() => void) | undefined
  readonly #delegated = Symbol('pending approval delegated')
  #settled = false
  #more: Omit<ApprovalAnswer, 'decision'> = {}

  /**
   * @param sessionId - Agent/Session identity owning the scoped request.
   * @param request - Host approval request projected through the Remote Event.
   */
  constructor(readonly sessionId: SessionId, request: ApprovalPresentationRequest) {
    this.kind = 'approval'
    nextApprovalKey += 1
    this.key = `approval:${String(nextApprovalKey)}`
    this.toolName = request.toolName
    this.callId = request.callId
    this.reason = request.reason
    this.displayReason = request.displayReason
    this.presentation = presentationOf(request)
    this.needsRoom = request.caution !== undefined || request.changes !== undefined
    const completion = Promise.withResolvers<ApprovalDecision>()
    this.result = completion.promise
    this.#resolve = completion.resolve
    this.#reject = completion.reject
    this.#signal = request.signal
    if (request.signal === undefined) {
      this.#onAbort = undefined
      return
    }
    const onAbort = (): void => {
      this.abort(request.signal?.reason ?? new Error('approval request was aborted'))
    }
    this.#onAbort = onAbort
    request.signal.addEventListener('abort', onAbort, { once: true })
    if (request.signal.aborted) onAbort()
  }

  /**
   * Availability of this pending request after answer or withdrawal.
   * @returns whether this request can still accept a decision.
   */
  get answerable(): boolean {
    return !this.#settled
  }

  /**
   * Resolve the Host waterfall with the user's decision.
   * @param outcome - supported interactive decision.
   * @param more - what the user chose or wrote with it, for a request that asked.
   */
  answer(outcome: ApprovalDecision, more: Omit<ApprovalAnswer, 'decision'> = {}): Promise<void> {
    return settlePendingComposer(() => {
      this.finish(() => {
        this.#more = more
        this.#resolve(outcome)
      })
    }, 'pending approval settlement failed')
  }

  /**
   * Add to a decision what the user gave with it.
   * @param decision - what {@link result} resolved to.
   * @returns the decision with the chosen way and the note.
   */
  answerOf(decision: ApprovalDecision): ApprovalAnswer {
    return { decision, ...this.#more }
  }

  /** Delegate an unanswered request to the next waterfall listener. */
  delegate(): void {
    if (this.#settled) return
    this.finish(() => { this.#reject(this.#delegated) })
  }

  /**
   * Test whether a rejection requests waterfall delegation.
   * @param reason - rejection received from {@link PendingApproval.result}.
   * @returns whether {@link PendingApproval.delegate} produced it.
   */
  isDelegation(reason: unknown): boolean {
    return reason === this.#delegated
  }

  /**
   * End an unanswered presentation when its transport, scope, or plugin lifetime ends.
   * @param reason - rejection exposed to the waiting Remote Event listener.
   */
  abort(reason: unknown): void {
    if (this.#settled) return
    this.finish(() => { this.#reject(reason) })
  }

  private finish(settle: () => void): void {
    if (this.#settled) throw new Error(`pending approval ${this.key} is already settled`)
    this.#settled = true
    if (this.#signal !== undefined && this.#onAbort !== undefined) {
      this.#signal.removeEventListener('abort', this.#onAbort)
    }
    settle()
  }
}

/** Locale lookup and the number of waiting requests, supplied by the approval registration. */
export interface ApprovalInjected {
  readonly hooks: {
    /** How many requests wait for the user in each Session, the shown one included. */
    readonly waitingCounts: HostObservable<ReadonlyMap<SessionId, number>>
  }
  /**
   * Resolve requester-owned copy in the current UI language.
   * @param reason - localized presentation text with an English fallback.
   * @returns text for the active UI language.
   */
  resolveReason(reason: NonNullable<ApprovalPresentationRequest['displayReason']>): string
}

/** Full props of the approval above the composer. */
export type ApprovalComposerProps =
  PropsRuntime<'conversation.composer.request'>
  & PropsRenderFactories
  & { matched: PendingApproval }
  & PropsLocale<'approval'>
  & InjectFace<ApprovalInjected>

/** Data and decisions accepted by the shared approval card. */
export interface ApprovalCardInput {
  /** Identity whose change resets the pending submission. */
  requestKey: string
  /** Localized question describing the requested operation. */
  title: string
  /** Localized scope or consequence of the decision. */
  description?: string
  /**
   * Localized lines to read before deciding, in the warning colour above the rest. Allowing waits until their end was in
   * sight and takes the button.
   */
  caution?: string
  /** Caller-localized warning label and explanation, with paragraphs separated by blank lines (`\n\n`). */
  warning?: { label: string; title: string; detail: string }
  /** Subject metadata for human recognition; the caller admits icon URLs. Never an authorization identity. */
  subject?: { name: string; icon?: string }
  /** Command line shown where the correlated Tool call's own would be. */
  command?: string
  /** File or directory the decision is about. */
  location?: ApprovalLocation
  /** Changes to files the decision is about. */
  changes?: DiffHunk[]
  /** Document the decision is about, drawn as Markdown. */
  document?: string
  /** Open on the owning surface when supplied. */
  onOpenDocument?: () => void
  /** Ways to allow it; the first is chosen to begin with. */
  choices?: readonly ApprovalChoice[]
  /** Asks for words to go with a refusal. */
  noteLabel?: string
  /** Leave out the allow action and the Enter key that takes it. */
  rejectOnly?: boolean
  /** Optional tool-owned detail rendered through the existing child slot. */
  callId?: ToolCallId
  /** Caller-specific scope label; ordinary approvals use Allow once and rememberable approvals use Allow. */
  allowLabel?: string
  /** How many other requests wait behind this one. */
  waitingAfter?: number
  /** Whether the caller still accepts an answer. */
  canAnswer: () => boolean
  /** Grant this request with the caller's stated scope. */
  onAllow: (choiceId?: string) => Promise<void>
  /** Refuse this request. */
  onReject: (note?: string) => Promise<void>
  /** Persistent choices paired with the remember checkbox; absent when the caller cannot save decisions. */
  remember?: {
    /** Grant persistently when the remember checkbox is checked. */
    onAllow: () => Promise<void>
    /** Refuse persistently when the remember checkbox is checked. */
    onReject: () => Promise<void>
  }
}
