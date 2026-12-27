/** Provider generations never own identifiers already bound to another installation. */
import type { AgentProvider, InstanceId, NativeFrame, NativeRef, NativeSession, Reservation } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { HostId, OperationId, Origin, SessionEntry } from '@openatelier/agent-contracts/public'
import { failure } from './failures.ts'
import { isStorableId, nativeKey, type Binding, type Snapshot } from './index-store.ts'

/** A registration has its own cancellation signal even when a provider object is reused. */
export interface Registration {
  readonly provider: AgentProvider
  readonly lifetime: AbortController
}

function owns(provider: AgentProvider, native: NativeRef): boolean {
  return provider.key === native.provider && provider.instance === native.instance
}

/** What the directory adds to a stored binding. */
interface Standing {
  readonly online: boolean
  readonly problem: SessionEntry['problem']
  /** Those of the Session its agent still allows. */
  readonly actions: SessionEntry['actions']
  readonly undelivered: OperationId | undefined
  readonly origin: Origin | undefined
  readonly isArchivedAlong: boolean
}

/** Project explicitly so future provider metadata cannot escape through object spread. */
export function present(row: Binding, hostId: HostId, standing: Standing): SessionEntry {
  const { online, problem: agentProblem, actions, undelivered, origin, isArchivedAlong } = standing
  const problem = agentProblem ?? row.problem
  return {
    ref: { hostId, id: row.id }, agentId: row.agentId, cwd: row.cwd, title: row.title, updatedAt: row.updatedAt,
    ...row.parent ? { parent: row.parent } : {},
    archived: row.archived, unread: row.unread, reachable: online && row.reachable, status: row.status,
    recovery: row.recovery, actions: agentProblem === undefined || agentProblem === 'agent-removed' ? actions : [],
    ...problem === undefined ? {} : { problem },
    ...row.archivedAt === undefined ? {} : { archivedAt: row.archivedAt },
    ...isArchivedAlong ? { isArchivedAlong } : {},
    ...undelivered === undefined ? {} : { undelivered },
    ...origin === undefined ? {} : { origin },
    ...row.lastPromptAt === undefined ? {} : { lastPromptAt: row.lastPromptAt },
    ...row.isAwaiting === undefined ? {} : { isAwaiting: row.isAwaiting },
    ...row.supplierId === undefined ? {} : { supplierId: row.supplierId },
    ...row.modelId === undefined ? {} : { modelId: row.modelId },
    ...row.strengthId === undefined ? {} : { strengthId: row.strengthId },
    ...row.context === undefined ? {} : { context: row.context },
    ...row.modeId === undefined ? {} : { modeId: row.modeId },
    ...row.segments === undefined ? {} : { segments: row.segments.map(({ records: _, ...segment }) => segment) },
  }
}

/** Whether a binding is of the same agent of the same daemon, whichever provider has it. */
function isSameNative(row: Binding, { native }: NativeSession): boolean {
  return row.native.instance === native.instance && row.native.id === native.id
}

/** Take a Session that went on with another agent to that one's provider.
 * @returns Its binding, or undefined when it did not: each move adds a segment, so fewer of them are of before.
 */
function moved(state: Snapshot, id: OaSessionId, session: NativeSession): Binding | undefined {
  const { native, agentId, segments = [] } = session
  const row = state.bindings.find(entry => entry.id === id && isSameNative(entry, session))
  if (!row || segments.length <= (row.segments?.length ?? 0)) return undefined
  const creation = state.creates.find(entry => entry.proposedId === id)
  for (const entry of creation ? [creation] : []) {
    entry.provider = native.provider
    entry.agentId = agentId
  }
  row.native = native
  row.agentId = agentId
  return row
}

/** Match a receipt or provider observation against both sides of the same binding. */
export function bind(state: Snapshot, provider: AgentProvider, session: NativeSession, reservation?: Reservation): OaSessionId {
  const { native, claimedId, agentId, cwd } = session
  if (!owns(provider, native) || !provider.agentIds.includes(agentId)) throw failure('conflict')
  const known = state.bindings.find(row => nativeKey(row.native) === nativeKey(native))
  const id = claimedId ?? known?.id ?? reservation?.proposedId
  if (!id) throw failure('conflict')
  const existing = known ?? moved(state, id, session)
  // The provider it left may still tell of it as it was there.
  if (existing === undefined && state.bindings.some(row => row.id === id && isSameNative(row, session))) return id
  if (existing && (existing.id !== id || existing.agentId !== agentId || existing.cwd !== cwd)) throw failure('conflict')
  if (reservation) {
    const { input, proposedId } = reservation
    // The daemon gives a Session that it takes over an id of its own.
    const hasReservedId = id === proposedId || 'key' in input
    if (agentId !== input.agentId || cwd !== input.cwd || !hasReservedId) {
      throw failure('conflict')
    }
    const creation = state.creates.find(row => row.operationId === input.operationId)
    if (!creation) throw failure('storage')
    if (creation.phase === 'bound' && creation.proposedId !== id) throw failure('conflict')
    creation.proposedId = id
    creation.phase = creation.configure ? 'bound' : 'ready'
  } else {
    const pending = state.creates.find(row => row.proposedId === id)
    if (pending && pending.phase !== 'ready') {
      delete pending.failure
      pending.phase = 'bound'
    }
  }
  if (existing && existing.updatedAt > session.updatedAt) {
    existing.removed = false
    return id
  }
  const binding: Binding = {
    id, native, agentId, cwd, title: session.title, updatedAt: session.updatedAt, lastPromptAt: session.lastPromptAt,
    archived: session.archived, archivedAt: session.archivedAt, unread: session.unread, reachable: session.reachable, removed: false,
    nativeParent: session.nativeParent, isAwaiting: session.isAwaiting,
    status: session.status, recovery: session.recovery, actions: [...session.actions],
    strengthId: session.strengthId, context: session.context,
    supplierId: session.supplierId, modelId: session.modelId, modeId: session.modeId, problem: session.problem,
    segments: session.segments?.map(({ records, ...segment }) => ({
      ...segment, suppliers: [...segment.suppliers],
      ...records === undefined ? {} : { records: { keys: [...records.keys], places: { ...records.places } } },
    })),
  }
  if (existing) Object.assign(existing, binding)
  else state.bindings.push(binding)
  return id
}

/** Point each Session of a daemon to the one whose agent opened it. The daemon tells of them in any order, and an agent may be
 * told of before its parent, or by another provider.
 */
function linkParents(state: Snapshot, instance: InstanceId): void {
  const rows = state.bindings.filter(row => row.native.instance === instance)
  const byNative = new Map(rows.filter(row => !row.removed).map(row => [row.native.id, row]))
  const parentOf = ({ nativeParent }: Binding) => nativeParent === undefined ? undefined : byNative.get(nativeParent)
  for (const row of rows) {
    const above = new Set<Binding>()
    for (let next = parentOf(row); next !== undefined && !above.has(next); next = parentOf(next)) above.add(next)
    // An agent may give another one any label, also those that would have two agents open each other.
    const parent = above.has(row) ? undefined : parentOf(row)
    row.parent = parent && { hostId: state.hostId, id: parent.id }
  }
}

/** Replace just one installation's visible set, retaining hidden bindings for reconciliation. */
function isStorable(session: NativeSession): boolean {
  return [session.native.id, session.claimedId, session.nativeParent].every(id => id === undefined || isStorableId(id))
}

/**
 * @returns How many sessions were left out because the index cannot store their identifiers, such as a DSH id with
 *   surrounding spaces. One such session must not take every other session of the source offline.
 */
export function applyFrame(state: Snapshot, provider: AgentProvider, frame: NativeFrame): number {
  const skipped = applyEntries(state, provider, frame)
  linkParents(state, provider.instance)
  return skipped
}

function applyEntries(state: Snapshot, provider: AgentProvider, frame: NativeFrame): number {
  if (frame.kind === 'remove') {
    if (!owns(provider, frame.key)) throw failure('conflict')
    const removed = state.bindings.find(row => nativeKey(row.native) === nativeKey(frame.key))
    if (removed) removed.removed = true
    return 0
  }
  if (frame.kind === 'upsert') {
    if (!isStorable(frame.entry)) return 1
    if (frame.entry.claimedId !== undefined) bind(state, provider, frame.entry)
    return 0
  }
  const entries = frame.entries.filter(isStorable)
  const unclaimed = new Set(entries.filter(entry => entry.claimedId === undefined).map(entry => nativeKey(entry.native)))
  for (const row of state.bindings) {
    if (owns(provider, row.native) && !unclaimed.has(nativeKey(row.native))) row.removed = true
  }
  const ids = new Set<OaSessionId>()
  for (const entry of entries) {
    if (entry.claimedId === undefined) continue
    const id = bind(state, provider, entry)
    if (ids.has(id)) throw failure('conflict')
    ids.add(id)
  }
  return frame.entries.length - entries.length
}
