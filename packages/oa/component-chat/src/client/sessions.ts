import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { UnwrittenRequest, WorkspaceSwitch } from './service.ts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionReference, SessionSummary, SessionTarget } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkspaceCreateRequest, WorkspaceNavigationOwner } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { CardId, ComponentCreateContext, ComponentId, NewComponent, OpenResult, SceneRequest } from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import { toDshSessionId, toDshSessionTarget, toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { StartingDrafts } from './starting.tsx'
import { CHAT_KIND, CHAT_SCENES, type ChatState, type ConversationTargetOf } from '../contract.ts'
import { OA_CHAT_CONFLICT, OA_CHAT_WORKSPACE_UNAVAILABLE } from './error-codes.ts'
import { observe, type Targets } from './targets.ts'
import { ConnectionsInSight, type HeldConversation } from './connections-in-sight.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    oaCanvasComponent: unknown
    /** The history connection of a conversation tab in a card in sight (connections-in-sight.ts). */
    oaCanvasInSight: unknown
  }
}

/** A conversation tab as the chat component knows it. */
export interface ConversationTab {
  readonly componentId: ComponentId
  readonly cardId: CardId
  readonly hostId: HostId | undefined
  readonly isOpen: boolean
  readonly target: ConversationTargetOf<'session'>
}

interface Hold {
  readonly reference: SessionReference
  readonly cancel: () => void
}

/**
 * The conversation target a Session is shown by: a subagent with its parent, which routes it.
 * @param target - the Session, or a subagent's address.
 * @returns the target a conversation tab's state holds.
 */
export function conversationTargetOf(target: SessionTarget): ConversationTargetOf<'session'> {
  if (typeof target === 'string') return { type: 'session', session: toOaSessionId(target) }
  return { type: 'session', session: toOaSessionId(target.childSessionId), parent: toOaSessionId(target.parentSessionId) }
}

function conversationScene(target: ConversationTargetOf<'session'>): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target } }
}

async function serialized<K, T>(queues: Map<K, Promise<void>>, key: K | undefined, run: () => Promise<T>): Promise<T> {
  if (key === undefined) return run()
  const previous = queues.get(key)
  const turn = Promise.withResolvers<void>()
  queues.set(key, turn.promise)
  try {
    if (previous) await previous
    return await run()
  } finally {
    turn.resolve()
    if (queues.get(key) === turn.promise) queues.delete(key)
  }
}

/** Open components own local drafts independently of the mounted conversation. */
export class CanvasSessions implements WorkspaceNavigationOwner {
  private readonly held = new Map<ComponentId, SessionReference>()
  private readonly pending = new Map<SessionId, Hold>()
  private readonly workspaceQueues = new Map<WorkspaceId, Promise<void>>()
  private readonly tabQueues = new Map<ComponentId, Promise<void>>()
  private readonly lifetime = new AbortController()
  private readonly inSight: ConnectionsInSight
  readonly switching = createSnapshotStore<ReadonlyMap<ComponentId, ConversationTargetOf<'session'>>>(new Map())
  readonly sessionsOnCanvas
  readonly locations
  /** The Sessions in open cards on the canvas shown, blank new ones too, each with one of its tabs (S12 三, 对话). */
  readonly openSessions

  constructor(private readonly ctx: Context, private readonly targets: Targets, private readonly starting: StartingDrafts) {
    this.locations = observe([ctx.canvas.components], () => {
      const locations = new Map<OaSessionId, ComponentId>()
      for (const { item, target } of this.entries()) locations.set(target.session, item.id)
      return locations
    })
    this.sessionsOnCanvas = observe([this.locations], () => new Set(this.locations.getSnapshot().keys()))
    this.openSessions = observe([ctx.canvas.components], () => {
      const open = new Map<SessionId, ComponentId>()
      for (const { item, target } of this.entries()) {
        if (item.status === 'open' && !open.has(toDshSessionId(target.session))) open.set(toDshSessionId(target.session), item.id)
      }
      return open
    })
    this.inSight = new ConnectionsInSight({
      tabs: () => this.heldConversations(),
      visible: ctx.canvas.view.visible,
      currentCanvas: ctx.canvas.currentCanvas,
      connect: target => ctx.sessions.retain(target, { source: 'oaCanvasInSight' }),
    })
  }

  /**
   * The conversation tabs of this host on the current canvas, open or in closed cards, with the Session each shows.
   * @returns them in the canvas's component order.
   */
  conversationTabs(): readonly ConversationTab[] {
    return [...this.entries()].map(({ item, target }) => ({
      componentId: item.id, cardId: item.cardId, hostId: item.hostId, isOpen: item.status === 'open', target,
    }))
  }

  private localSession(hostId: HostId | undefined, state: unknown): ConversationTargetOf<'session'> | undefined {
    if (hostId !== undefined && hostId !== this.ctx.hosts.local) return undefined
    const parsed = this.targets.state.safeParse(state)
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
    if (!parsed.success || parsed.data.target.type !== 'session') return undefined
    return parsed.data.target
  }

  private *entries() {
    for (const item of this.ctx.canvas.components.getSnapshot()) {
      if (item.kind !== CHAT_KIND) continue
      const target = this.localSession(item.hostId, item.state)
      if (target) yield { item, target }
    }
  }

  /** The open conversation tabs this holds a Session for, as their history connections in sight follow them. */
  private heldConversations(): HeldConversation[] {
    const canvasOf = new Map(this.ctx.canvas.cards.getSnapshot().map(card => [card.id, card.canvasId]))
    const conversations: HeldConversation[] = []
    for (const { item, target } of this.entries()) {
      const canvasId = canvasOf.get(item.cardId)
      if (!this.held.has(item.id) || canvasId === undefined) continue
      conversations.push({
        componentId: item.id, cardId: item.cardId, canvasId, sessionId: toDshSessionId(target.session),
        target: toDshSessionTarget(target, this.ctx.sessions),
      })
    }
    return conversations
  }

  private retain(id: SessionTarget): SessionReference {
    return this.ctx.sessions.retain(id, { source: 'oaCanvasComponent', connection: false })
  }

  watch(): () => void {
    const reconcile = () => {
      const open = new Set(this.switching.getSnapshot().keys())
      for (const { item, target } of this.entries()) {
        if (item.status !== 'open') continue
        // Records publish optimistically. Keep the old binding until the Host accepts the new target.
        if (this.switching.getSnapshot().has(item.id)) continue
        const id = toDshSessionId(target.session)
        if (!target.parent && !this.pending.has(id) && !this.ctx.sessions.list.getSnapshot().byId[id]) continue
        open.add(item.id)
        const previous = this.held.get(item.id)
        if (previous?.sessionId === id) continue
        const pending = this.pending.get(id)
        this.held.set(item.id, pending?.reference ?? this.retain(toDshSessionTarget(target, this.ctx.sessions)))
        this.pending.delete(id)
        previous?.release()
      }
      const heldBefore = this.held.size
      for (const [id, reference] of this.held) {
        if (open.has(id)) continue
        this.held.delete(id)
        reference.release()
      }
      if (this.held.size < heldBefore) this.ctx.agentSessions.keepDrafts(new Set(this.takenSessions()))
      this.inSight.reconcile()
    }
    // Retaining a Session also publishes a catalog snapshot. Reconcile missing identities only on membership changes.
    const catalog = this.ctx.sessions.list
    let ids = catalog.getSnapshot().ids
    const stopCatalog = catalog.subscribe(() => {
      const next = catalog.getSnapshot().ids
      if (ids.length === next.length && ids.every((id, index) => id === next[index])) return
      ids = next
      reconcile()
    })
    const stop = this.ctx.canvas.components.subscribe(reconcile)
    const stopSwitching = this.switching.subscribe(reconcile)
    reconcile()
    const stopInSight = this.inSight.watch()
    return () => {
      stop()
      stopCatalog()
      stopSwitching()
      stopInSight()
      this.lifetime.abort()
      for (const hold of this.pending.values()) hold.cancel()
      for (const reference of this.held.values()) reference.release()
      this.held.clear()
    }
  }

  open(target: SessionTarget): void {
    void this.openOnCanvas(conversationScene(conversationTargetOf(target)))
      .catch((error: unknown) => { console.error('Cannot open conversation', error) })
  }

  async openRecent(id: SessionId): Promise<boolean> {
    if (this.lifetime.signal.aborted) return false
    const result = await this.openOnCanvas(this.sceneOf(id))
    return result.status === 'opened' || result.status === 'revealed' || result.status === 'choosing'
  }

  /**
   * The conversation scene a Session opens as, as the search panel asks where it is open and opens it in a new card.
   * @param id - the Session; a subagent's opens under its parent.
   * @returns the request.
   */
  sceneOf(id: SessionId): SceneRequest {
    return conversationScene(conversationTargetOf(this.ctx.sessions.subagentAddress(id) ?? id))
  }

  /**
   * The user opens a conversation (L5): the canvas brings its card on this canvas to them (or asks which, when it is
   * in several), or opens a new card beside the focused one.
   */
  private openOnCanvas(request: SceneRequest): Promise<OpenResult> {
    const near = this.ctx.canvas.focused.getSnapshot()?.cardId
    return this.ctx.canvas.open(request, { userInitiated: true, ...near === undefined ? {} : { near } })
  }

  /** @returns local Sessions unavailable for reuse until their tabs and reservations are gone. */
  private takenSessions(): readonly SessionId[] {
    const taken = new Set(this.pending.keys())
    for (const source of this.switching.getSnapshot().values()) taken.add(toDshSessionId(source.session))
    for (const { hostId, state } of this.ctx.canvas.storedComponentsOf(CHAT_KIND)) {
      const target = this.localSession(hostId, state)
      if (target) taken.add(toDshSessionId(target.session))
    }
    return [...taken]
  }

  /**
   * Tell whether a conversation is in an open card, on the canvas shown or another one.
   * @param session - the conversation.
   * @returns whether the user has it open.
   */
  isOpen(session: SessionId): boolean {
    return this.ctx.canvas.storedComponentsOf(CHAT_KIND).some(({ hostId, state, status }) => {
      const target = status === 'open' ? this.localSession(hostId, state) : undefined
      return target !== undefined && toDshSessionId(target.session) === session
    })
  }

  private async initialize(
    request: WorkspaceCreateRequest,
    signal: AbortSignal,
    origin: 'init' | 'picker',
  ): Promise<ChatState | undefined> {
    const active = AbortSignal.any([signal, this.lifetime.signal])
    if (active.aborted) return undefined
    const taken = this.takenSessions()
    // The blank Session used next may be one a closed tab left, with an agent chosen for it.
    this.ctx.agentSessions.keepDrafts(new Set(taken))
    const id = await request.create(taken)
    // eslint-disable-next-line typescript/no-unnecessary-condition -- Abort may occur during await.
    if (active.aborted) return undefined
    const cancel = this.reserve(id, origin === 'picker' ? active : undefined)
    try {
      request.prepare?.(id)
      return { target: conversationTargetOf(id) }
    } catch (error) {
      cancel()
      throw error
    }
  }

  private reserve(id: SessionId, signal?: AbortSignal): () => void {
    if (this.pending.has(id)) throw new HarnessError(this.ctx.locale.bind('oaChat')('opening'), OA_CHAT_CONFLICT)
    const reference = this.retain(this.ctx.sessions.subagentAddress(id) ?? id)
    const cancel = () => {
      if (this.pending.get(id)?.reference !== reference) return
      this.pending.delete(id)
      reference.release()
    }
    this.pending.set(id, { reference, cancel })
    // The canvas ends the picker before publishing its component in the same step.
    // Let watch take ownership first. A withdrawn picker leaves this reservation pending.
    signal?.addEventListener('abort', () => { queueMicrotask(cancel) }, { once: true })
    return cancel
  }

  /**
   * Make a Session for a tab being made, and hand it what was typed into the tab's input meanwhile (K12).
   * @param request - how the Session is made.
   * @param signal - the tab's; it aborts when the tab goes.
   * @param origin - `picker` when the tab, not the caller, decides whether the Session lands.
   * @returns the tab's state; undefined once the tab is gone.
   */
  private async startSession(
    request: WorkspaceCreateRequest, signal: AbortSignal, origin: 'init' | 'picker',
  ): Promise<ChatState | undefined> {
    const state = await this.initialize(request, signal, origin)
    if (state !== undefined) await this.starting.settle(signal, state.target, this.ctx.hosts.local)
    return state
  }

  create(request: WorkspaceCreateRequest, card?: CardId): Promise<SessionId | undefined> {
    const near = this.ctx.canvas.focused.getSnapshot()?.cardId
    return serialized(this.workspaceQueues, request.workspaceId, async () => {
      if (this.lifetime.signal.aborted) return undefined
      let created: SessionId | undefined
      let accepted = false
      try {
        const first: NewComponent = { kind: CHAT_KIND, mode: 'init', init: async (signal) => {
          const state = await this.startSession(request, signal, 'init')
          if (state?.target.type === 'session') created = toDshSessionId(state.target.session)
          return state
        } }
        const result = card === undefined
          ? await this.ctx.canvas.createCard({ ...near === undefined ? {} : { near }, userInitiated: true, first })
          : await this.ctx.canvas.addComponent(card, first, { userInitiated: true })
        accepted = result.status === 'opened' || result.status === 'revealed'
        return accepted ? created : undefined
      } finally {
        if (!accepted && created !== undefined) this.pending.get(created)?.cancel()
      }
    })
  }

  /** Queue the tab first: a later pick may need the draft the current write is still handing off. */
  switchWorkspace(request: WorkspaceSwitch): Promise<void> {
    return serialized(this.tabQueues, request.info.component.id, () =>
      serialized(this.workspaceQueues, request.workspace, async () => {
        await this.replaceSession(request, this.blank(request.workspace))
      }))
  }

  /**
   * Use a conversation of a card nothing is written in yet for a new one (see `ChatComponentService.reuseUnwritten`).
   * @param request - the card, the project and how to make a conversation in it.
   * @returns the conversation its tab shows now; undefined when the card has none, or the change did not land.
   */
  async reuseUnwritten({ cardId, workspaceId, create }: UnwrittenRequest): Promise<OaSessionId | undefined> {
    const { byId } = this.ctx.sessions.list.getSnapshot()
    const unwritten = [...this.entries()].find(({ item, target }) => item.cardId === cardId && item.status === 'open'
      && byId[toDshSessionId(target.session)]?.blank === true && this.starting.isUnwritten(target, item.hostId))
    if (unwritten === undefined) return undefined
    const { item, target } = unwritten
    const current = this.ctx.workspaces.list.getSnapshot().items
      .find(workspace => workspace.sessionIds.includes(toDshSessionId(target.session)))
    if (current?.workspaceId === workspaceId) return target.session
    const info: WorkspaceSwitch['info'] = {
      component: { id: item.id }, target, replaceTarget: next => this.ctx.canvas.setState(item.id, { target: next }),
    }
    const replaced = await serialized(this.tabQueues, item.id, () => serialized(this.workspaceQueues, workspaceId, () =>
      this.replaceSession({
        info, signal: this.lifetime.signal, carrySettings: (to, from) => this.starting.carrySettings(to, from, item.hostId),
        // Nothing is written, so there is no draft to wait for or to move.
        readyToMove: () => Promise.resolve(), moveDraft: () => {},
      }, { cause: 'new', create })))
    return replaced === undefined ? undefined : toOaSessionId(replaced)
  }

  /** @returns the conversation the tab shows from now on; undefined when it stays with its own. */
  private async replaceSession(
    { info, signal, carrySettings, readyToMove, moveDraft }: Omit<WorkspaceSwitch, 'workspace'>, request: WorkspaceCreateRequest,
  ): Promise<SessionId | undefined> {
    const key = info.component.id
    const state = await this.initialize(request, signal, 'init')
    if (!state) return undefined
    const id = toDshSessionId(state.target.session)
    const reservation = this.pending.get(id)
    const source = this.held.get(key)
    const isOver = (): boolean => this.held.get(key) !== source || signal.aborted || this.lifetime.signal.aborted
    if (!source || isOver()) {
      reservation?.cancel()
      return undefined
    }
    try {
      await carrySettings(id, source.sessionId)
    } catch (error) {
      reservation?.cancel()
      throw error
    }
    if (isOver()) {
      reservation?.cancel()
      return undefined
    }
    const current = info.target.session === toOaSessionId(source.sessionId) ? info.target : conversationTargetOf(source.sessionId)
    this.switching.set(new Map(this.switching.getSnapshot()).set(key, current))
    try {
      const result = await info.replaceTarget(state.target)
      if (result.status !== 'written') return undefined
      await readyToMove()
      // Given up meanwhile, the user goes on where they were: an answer that comes late does not take them away.
      const isTakenBack = signal.aborted && (await info.replaceTarget(current)).status === 'written'
      if (isTakenBack) return undefined
      moveDraft(id, source.sessionId)
      return id
    } finally {
      const remaining = new Map(this.switching.getSnapshot())
      remaining.delete(key)
      this.switching.set(remaining)
      reservation?.cancel()
    }
  }

  /** Have every tab on one conversation show another, which this holds until the tabs took it over. */
  async showSession(from: SessionId, to: SessionId): Promise<void> {
    const cancel = this.reserve(to)
    try {
      const state: ChatState = { target: conversationTargetOf(to) }
      const tabs = [...this.entries()].filter(({ target }) => target.session === toOaSessionId(from))
      await Promise.all(tabs.map(({ item }) => this.ctx.canvas.setState(item.id, state)))
    } finally {
      cancel()
    }
  }

  /** Replace the invoking tab with a fresh conversation in the same workspace. */
  async clearConversation(session: SessionId): Promise<SessionId | undefined> {
    const tab = this.openSessions.getSnapshot().get(session)
    const entry = [...this.entries()].find(({ item }) => item.id === tab)
    if (!entry) return undefined
    const { item, target } = entry
    const workspace = this.workspaceNear(session)
    const settings = this.ctx.agentSessions.settingsOf(session)
    return serialized(this.tabQueues, item.id, () => serialized(this.workspaceQueues, workspace, () => {
      if (this.held.get(item.id)?.sessionId !== session) return Promise.resolve(undefined)
      return this.replaceSession({
        info: { component: { id: item.id }, target, replaceTarget: next => this.ctx.canvas.setState(item.id, { target: next }) },
        signal: this.lifetime.signal,
        carrySettings: (to) => { this.ctx.agentSessions.choose(to, settings); return Promise.resolve() },
        readyToMove: () => Promise.resolve(), moveDraft: () => {},
      }, this.blank(workspace))
    }))
  }

  private blank(workspaceId: WorkspaceId): WorkspaceCreateRequest {
    return { cause: 'new', workspaceId, create: exclude => this.ctx.uiWorkspace.connectWorkspace(workspaceId, { exclude }) }
  }

  /**
   * The chat kind's `start`: a grid's 对话 icon makes a blank Session in the workspace of the conversation the user was
   * in, else the default one (卡片实现规格 10.3). The tab decides whether it lands, so the reservation follows the tab.
   * @param context - the tab being made.
   * @returns the tab's state; undefined once the tab is gone.
   */
  async start(context: ComponentCreateContext): Promise<ChatState | undefined> {
    const nearby = [...this.entries()].find(({ item }) => item.id === context.near)
    const id = this.workspaceNear(nearby === undefined ? undefined : toDshSessionId(nearby.target.session))
    return serialized(this.workspaceQueues, id, () => this.startSession(this.blank(id), context.signal, 'picker'))
  }

  /**
   * A new blank Session in a card of its own beside the focused card (K10), in the workspace of a conversation the
   * user was in (「添加到对话…」 新开一个对话).
   * @param near - that conversation's Session; the default workspace without one.
   * @param path - A new checkout, if requested.
   * @param inTab - Add a tab to the source card.
   * @returns the Session once its card opened; undefined when the card did not land.
   */
  async createBlank(near: SessionId | undefined, path?: string, inTab = false): Promise<SessionId | undefined> {
    const id = path === undefined ? this.workspaceNear(near) : (await this.ctx.workspaces.create({ path })).workspaceId
    const tab = near === undefined ? undefined : this.openSessions.getSnapshot().get(near)
    const card = tab === undefined ? undefined : [...this.entries()].find(({ item }) => item.id === tab)?.item.cardId
    return this.create(this.blank(id), inTab ? card : undefined)
  }

  /** The workspace a new conversation beside a Session goes into: that Session's, else the default one (卡片实现规格 10.3). */
  private workspaceNear(session: SessionId | undefined): WorkspaceId {
    // A Session of another agent is in no workspace's list; it belongs to the one of its directory.
    const directory = session === undefined ? undefined : this.ctx.agentSessions.sessions.getSnapshot().get(session)?.cwd
    const workspace = session === undefined ? undefined : this.ctx.workspaces.list.getSnapshot().items
      .find(item => item.sessionIds.includes(session) || item.path === directory)
    const id = workspace?.workspaceId ?? this.ctx.uiWorkspace.defaultWorkspace()
    if (!id) throw new HarnessError(this.ctx.locale.bind('oaChat')('noWorkspace'), OA_CHAT_WORKSPACE_UNAVAILABLE)
    return id
  }
}

/**
 * Tell the name a conversation goes by.
 * @param summary - what is listed of it.
 * @returns its own title, or for a subagent's what its main conversation called it; undefined when it has neither.
 */
export function titleOf(summary: SessionSummary | undefined): string | undefined {
  const own = summary?.title?.trim()
  if (own || summary?.origin !== 'subagent') return own || undefined
  // DSH shows the id of one that was given no name.
  return summary.displayTitle === summary.id ? undefined : summary.displayTitle.trim() || undefined
}
