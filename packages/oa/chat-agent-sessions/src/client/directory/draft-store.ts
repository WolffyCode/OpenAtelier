/** Card-owned draft locations and the creation state this browser can recover. */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { BackendCalls, CreateAgentRequestOptions, CreateWorkspaceRequestOptions } from '@openatelier/backend-contract'
import type { Base } from '../workspaces/base.ts'
import { storedMap, storeMap } from '../stored.ts'

const storageKey = 'oa.drafts'

export type DraftId = Branded<'openatelier.draftId'>
export type DraftPlace =
  | { readonly kind: 'none' }
  | { readonly kind: 'project'; readonly path: string }
  | { readonly kind: 'worktree'; readonly path: string; readonly base?: Base }
  | { readonly kind: 'workspace'; readonly workspaceId: string; readonly path: string }

type WorktreeSource = Pick<Extract<CreateWorkspaceRequestOptions['source'], { kind: 'worktree' }>,
  'kind' | 'projectId' | 'action' | 'refName' | 'checkoutSource'> & { cwd: string; worktreeSlug: string }

export type Route =
  | { readonly kind: 'chat'; readonly workspaceId: string; readonly path: string }
  | { readonly kind: 'workspace'; readonly source: { kind: 'directory'; path: string } | { kind: 'managed_directory' } | WorktreeSource }

export type DraftChoice = Readonly<Pick<CreateAgentRequestOptions,
  'model' | 'modeId' | 'thinkingOptionId' | 'providerOptions' | 'systemPrompt'>> & { readonly provider: string }

/** The fork context was fetched when the user branched, before any first message. */
export interface DraftOrigin {
  readonly agentId: string
  readonly title: string
  readonly attachment: NonNullable<Awaited<ReturnType<BackendCalls['chat.forkContext']>>['attachment']>
}

interface DraftRecord {
  readonly choice?: DraftChoice
  readonly origin?: DraftOrigin
  readonly attempt?: { readonly fingerprint: string; readonly route: Route }
  readonly built?: { readonly place: DraftPlace; readonly workspaceId: string; readonly path: string }
  readonly round?: number
  readonly created?: OaSessionId
}

/** @returns a local id that cannot be mistaken for an agent id. */
export function newDraftId(): DraftId {
  return brandString<DraftId>(`draft-${randomUUID()}`)
}

/** One store for all canvases in a window. The composer owns the text, images and user attachments. */
export class DraftStore {
  private records = storedMap<DraftId, DraftRecord>(storageKey)
  private places = new Map<DraftId, DraftPlace>()
  private readonly opening = new Set<DraftId>()
  private readonly starting = new Set<DraftId>()
  private readonly completed = createSnapshotStore<ReadonlyMap<DraftId, OaSessionId>>(this.createdIds())
  readonly created: HostObservable<ReadonlyMap<DraftId, OaSessionId>> = this.completed

  /** Hold the draft until a card first reports it or opening the card fails. */
  open(id: DraftId, place: DraftPlace, init: Pick<DraftRecord, 'choice' | 'origin'> = {}): void {
    if (init.choice || init.origin) this.write(id, init)
    this.opening.add(id)
    this.places.set(id, place)
  }

  discard(id: DraftId): void {
    if (this.records.has(id)) this.write(id, undefined)
    this.opening.delete(id)
    this.places.delete(id)
  }

  /** Reconcile against all stored cards, including those outside the current canvas. */
  keep(all: ReadonlyMap<DraftId, DraftPlace>): void {
    const places = new Map(all)
    for (const id of this.opening) {
      if (all.has(id)) this.opening.delete(id)
      else {
        const pending = this.places.get(id)
        if (pending) places.set(id, pending)
      }
    }
    this.places = places
    const kept = storedMap<DraftId, DraftRecord>(storageKey)
    let removed = false
    for (const id of kept.keys()) {
      if (!places.has(id)) {
        kept.delete(id)
        removed = true
      }
    }
    if (removed) storeMap(storageKey, kept)
    this.records = kept
    const before = this.completed.getSnapshot()
    const after = this.createdIds()
    if (before.size !== after.size || [...after].some(([id, agent]) => before.get(id) !== agent)) this.completed.set(after)
  }

  placeOf(id: DraftId): DraftPlace | undefined {
    return this.places.get(id)
  }

  setPlace(id: DraftId, place: DraftPlace): void {
    if (this.places.has(id) && !this.busy(id) && !this.record(id).created) this.places.set(id, place)
  }

  record(id: DraftId): DraftRecord {
    return this.records.get(id) ?? {}
  }

  choose(id: DraftId, choice: DraftChoice): void {
    if (this.places.has(id) && !this.busy(id) && !this.record(id).created) this.write(id, { ...this.record(id), choice })
  }

  busy(id: DraftId): boolean {
    return this.starting.has(id)
  }

  begin(id: DraftId): boolean {
    if (this.starting.has(id)) return false
    this.starting.add(id)
    return true
  }

  end(id: DraftId): void {
    this.starting.delete(id)
  }

  rememberAttempt(id: DraftId, attempt: NonNullable<DraftRecord['attempt']>): void {
    const { built, ...record } = this.record(id)
    const keep = attempt.route.kind === 'chat' && attempt.route.workspaceId === built?.workspaceId
    this.write(id, { ...record, ...(keep && { built }), attempt })
  }

  /** An edited retry can start an agent directly where the previous attempt finished provisioning. */
  rememberBuilt(id: DraftId, built: NonNullable<DraftRecord['built']>): void {
    if (this.places.has(id)) this.write(id, { ...this.record(id), built })
  }

  /** A terminal provision failure is replayed forever under the same key. Advance and forget its route together. */
  nextRound(id: DraftId): void {
    const { attempt, round = 0, ...rest } = this.record(id)
    if (attempt) this.write(id, { ...rest, round: round + 1 })
  }

  forgetAttempt(id: DraftId): void {
    const { attempt, ...rest } = this.record(id)
    if (attempt) this.write(id, rest)
  }

  /** Persist before handing the snapshot to the conversation list. */
  rememberCreated(id: DraftId, agent: OaSessionId): void {
    if (this.places.has(id)) this.write(id, { ...this.record(id), created: agent })
  }

  /** Notify tabs only after the list and provisional timeline row are ready. */
  publishCreated(id: DraftId): void {
    if (this.records.get(id)?.created) this.completed.set(this.createdIds())
  }

  /** Keep the receipt until the last card pointing to this draft has switched. */
  clearChoiceAndOrigin(id: DraftId): void {
    const created = this.records.get(id)?.created
    if (created) this.write(id, { created })
  }

  private createdIds(): ReadonlyMap<DraftId, OaSessionId> {
    const ids = new Map<DraftId, OaSessionId>()
    for (const [id, record] of this.records) {
      if (record.created) ids.set(id, record.created)
    }
    return ids
  }

  private write(id: DraftId, record: DraftRecord | undefined): void {
    const next = storedMap<DraftId, DraftRecord>(storageKey)
    if (record && Object.keys(record).length > 0) next.set(id, record)
    else next.delete(id)
    storeMap(storageKey, next)
    this.records = next
  }
}
