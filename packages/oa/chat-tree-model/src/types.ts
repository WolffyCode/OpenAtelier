/** Shared directory, per-tab state, actions and viewport rows. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'

/** TreeSession identity within the source host. */
export type Id = OaSessionId

/** Canonical project identity. */
export type ProjectId = Branded<'tree.project'>

/** Stable identity of a structural row. */
export type TreeKey = Branded<'tree.row'>

/** A card the source can open a conversation in. */
export type TreeCardId = Branded<'tree.card'>

/** Immutable source of an independent conversation. */
export type TreeDetachment = { readonly parent: Id; readonly at: number }

/** Conversation kinds in the shared catalog. */
export type Kind = 'ordinary' | 'groupChat' | 'super'

/** Display priority after folding simultaneous activity. */
export type Priority = 'attention' | 'failed' | 'running' | 'unread' | 'done'

/** Independent session activity flags. */
export type Status = {
  readonly pending?: 'approval' | 'plan-review' | 'question'
  readonly failed: boolean
  readonly running: boolean
  readonly unread: boolean
}

/** Operations the connected provider offers. */
export type Capability = 'detach' | 'open' | 'new' | 'rename' | 'read' | 'unread' | 'fork' | 'stop'
  | 'archive' | 'restore' | 'reveal' | 'locate' | 'members' | 'stopMembers' | 'stopTickets' | 'pin' | 'unpin'

/** Shared workspace facts. */
export type TreeProject = {
  readonly id: ProjectId
  readonly path: string
  readonly title: string
  readonly createdAt: number
  readonly availability: 'ok' | 'missing' | 'unknown'
  readonly can: readonly Capability[]
}

/** TreeSession facts independent of any one tree. */
export type TreeSession = {
  readonly id: Id
  readonly kind: Kind
  readonly project: ProjectId | null
  readonly title: string | null
  readonly status: Status
  readonly can: readonly Capability[]
  readonly cli?: {
    readonly id: string
    readonly name: string
  }
  readonly model?: string
  readonly cwd?: string
  readonly createdAt?: number
  readonly lastPromptAt?: number
  readonly lastActiveAt?: number
  readonly detached?: TreeDetachment
  readonly forkOf?: Id
  readonly archived: boolean
  readonly archivedAt?: number
}

/** Ordered relationship owned by the source. */
export type Edge = { readonly parent: Id; readonly order: number } & (
  | { readonly role: 'agent' | 'logical'; readonly child: Id }
  | { readonly role: 'member'; readonly child: Id; readonly name: string }
  | { readonly role: 'ticket'; readonly child: Id; readonly ticketId: string; readonly title: string; readonly done: boolean })

/** Catalog availability and next retry time. */
export type Connection = { readonly phase: 'loading' | 'ready' } | { readonly phase: 'offline'; readonly retryAt?: number }

/** Shared, authoritative directory including global pin order. */
export type Catalog = {
  readonly sessions: readonly TreeSession[]
  readonly edges: readonly Edge[]
  readonly projects: readonly TreeProject[]
  readonly open: readonly Id[]
  readonly active?: Id
  readonly connection: Connection
  readonly pinnedSessionIds: readonly Id[]
  readonly archiveOrder: readonly Id[]
  readonly searchLimit: number
  readonly canPick: boolean
}

/** Organization of one tree. */
export type Preferences = {
  readonly group: 'location' | 'status'
  readonly sort: 'prompt' | 'created' | 'manual'
  readonly showTime: boolean
  readonly showProject: boolean
  readonly filter: readonly (ProjectId | null)[]
}

/** Only these values belong to the canvas component record. */
export type TreeState = {
  readonly projects: readonly ProjectId[]
  readonly collapsed: readonly TreeKey[]
  readonly expandedNodes: readonly Id[]
  readonly manual: readonly {
    readonly project: ProjectId | null
    readonly ids: readonly Id[]
  }[]
  readonly preferences: Preferences
}

/** Activity of a single owned subtree. */
export type Aggregate = {
  readonly priority: Priority
  readonly descendants: number
  readonly runningAgents: number
  readonly running: boolean
  readonly truncated: boolean
}

/** Half-open UTF-16 range within the displayed title. */
export type HitRange = readonly [number, number]

/** Structural headings of a tree. */
export type Section = 'pins' | 'projects' | 'unassigned' | 'archive' | Priority | Kind

/** Structural depth excludes headings and projects. */
export type Common = {
  /** Direct parent absent from the ready catalog. */
  readonly missingParent?: boolean
  /** Nearest explicitly archived ancestor, including when a higher one also blocks restoration. */
  readonly restoreOwner?: { readonly id: Id; readonly title: string | null }
  readonly key: TreeKey
  readonly depth: number
  readonly parentKey?: TreeKey
  readonly expanded?: boolean
  readonly containsActive: boolean
  readonly aggregate: Aggregate
  readonly hits: readonly HitRange[]
  readonly quick: readonly Action[]
}

/** A conversation occurrence and its incoming relation. */
export type Node = { readonly session: TreeSession; readonly edge?: Edge }

/** A stable list entry for the requested viewport. */
export type TreeRow = Common & (
  | { readonly type: 'section'; readonly section: Section; readonly count: number; readonly project?: ProjectId | null }
| {
  readonly type: 'project'
  readonly project: TreeProject
  readonly unread: number
  readonly archivable: number
  readonly archived: number
}
| {
  readonly type: 'node'
  readonly node: Node
  readonly title: string | null
  readonly path: readonly string[]
  readonly checked: boolean
  readonly pinned: boolean
  readonly priority: Priority
  readonly time?: number
  readonly progress?: {
    readonly done: number
    readonly total: number
  }
}
  | { readonly type: 'reference'; readonly target: TreeKey; readonly title: string; readonly owner: string }
  | { readonly type: 'more' | 'less' | 'loadArchive'; readonly count: number }
  | { readonly type: 'emptyProjects' | 'emptyConversations' | 'emptyArchive' | 'limit' })

/** Details that may not have arrived yet. */
export type DetailField = 'cli' | 'model' | 'createdAt' | 'lastPromptAt' | 'lastActiveAt'
  | 'cwd' | 'forkOf' | 'archivedAt' | 'parent' | 'members'

/** Absent fields listed in unknown are pending. */
export type Detail = {
  readonly detachedFrom?: { readonly id: Id; readonly title: string | null; readonly at: number }
  /** Direct parent absent from the ready catalog. */
  readonly missingParent?: boolean
  /** Nearest explicitly archived ancestor, including when a higher one also blocks restoration. */
  readonly restoreOwner?: { readonly id: Id; readonly title: string | null }
  readonly row: TreeRow
  readonly unknown: readonly DetailField[]
  readonly project?: TreeProject
  readonly parent?: TreeSession
  readonly forkTitle?: string
  /** The conversations under this one at any depth, and those of them that are not done, the most pressing first. */
  readonly descendants?: {
    readonly count: number
    readonly busy: readonly { readonly title: string | null; readonly priority: Priority }[]
  }
  readonly children: readonly Edge[]
  readonly members: readonly TreeSession[]
}

/** Localized actions in presentation order. */
export type Action = 'detach' | 'more' | 'plugin' | 'preferences' | 'open' | 'openNew' | 'locate' | 'pin' | 'unpin'
  | 'unpinAll' | 'read' | 'unread' | 'readProject' | 'select' | 'fork' | 'copy' |
  'reveal' | 'rename' | 'stop' | 'archive' | 'stopArchive'
  | 'restore' | 'archiveProject' | 'addProject' | 'relocate' | 'removeProject' |
  'expandAll' | 'collapseAll' | 'expandOnly' | 'new' | 'search'
  | 'showArchive' | 'manageMembers' | 'toggleTickets' | 'stopMembers' | 'stopTickets'

/** Fields offered for copying. */
export type CopyField = 'title' | 'id' | 'parent' | 'path' | 'member' | 'ticket'

/** Menu ownership independent of keyboard focus. */
export type MenuTarget = TreeKey | 'tab' | 'display'

/** An action tied to a specific menu target. */
export type Invoke = { readonly type: 'invoke'; readonly key: MenuTarget } & (
  | { readonly action: 'plugin'; readonly pluginId: string }
  | { readonly action: 'copy'; readonly field: CopyField; readonly member?: Id; readonly ticketId?: string }
  | { readonly action: 'preferences'; readonly value: Partial<Preferences> }
  | {
    readonly action: Exclude<Action,'plugin' | 'copy' | 'preferences'>
    readonly kind?: Kind
    /** Of 'new': in a card of its own this once, whatever the tab's rule. */
    readonly inNewCard?: boolean
  })

/** A menu entry and its optional children. */
export type MenuItem = {
  readonly action: Action
  readonly kind?: Kind
  readonly field?: CopyField
  readonly disabled: boolean
  readonly checked?: boolean
  readonly option?: 'group' | 'sort' | 'show' | 'filter' | 'location' | 'status' | 'prompt' | 'created' | 'manual' | 'showTime' | 'showProject' | 'project'
  readonly project?: ProjectId | null
  readonly value?: string
  readonly command?: Invoke
  readonly items?: readonly MenuItem[]
}

/** An external session action resolved at execution time. */
export type PluginAction = {
  readonly id: string
  readonly label: string
  readonly disabled: boolean
  readonly command: Invoke
}

/** Ordered groups with a dedicated slot for external contributions. */
export type MenuGroup = {
  readonly type: 'actions'
  readonly items: readonly MenuItem[]
} | {
  readonly type: 'plugins'
  readonly session: Id
  readonly actions: readonly PluginAction[]
}

/** Permitted reorder and transfer operations. */
export type Drag = {
  readonly key: TreeKey
  readonly reorderGroup?: TreeKey
  readonly transfer?: {
    readonly mime: 'application/x-dsh-session'
    readonly value: Id
  }
}

/** Intents accepted from a tree view. */
export type Command = Invoke
  | { readonly type: 'openIn'; readonly key: TreeKey; readonly card: TreeCardId }
  | { readonly type: 'toggleRead'; readonly key: TreeKey } | { readonly type: 'expand' | 'showAll'; readonly key: TreeKey; readonly value: boolean }
| {
  readonly type: 'activate'
  readonly key: TreeKey
  readonly shift: boolean
  readonly middle: boolean
  readonly at: {
    readonly x: number
    readonly y: number
  }
} | {
  readonly type: 'focus'
  readonly key: TreeKey | null
}
| {
  readonly type: 'move'
  readonly direction: 'up' | 'down' | 'left' | 'right'
} | {
  readonly type: 'preferences'
  readonly value: Partial<Preferences>
}
| {
  readonly type: 'query' | 'edit'
  readonly value: string
} | {
  readonly type: 'directory'
  readonly path: string
  readonly replace?: ProjectId
}
  | { readonly type: 'reorder'; readonly key: TreeKey; readonly group: TreeKey; readonly before: TreeKey | null }
| {
  readonly type: 'confirm' | 'cancel' | 'escape' | 'dismiss' | 'undo' | 'dismissUndo' | 'exitSelection' | 'archiveSelection' | 'moreArchive' | 'clearArchiveFilter' | 'retry' | 'openForkSource' | 'blurSearch' | 'exitSearch'
}

/** Reasons a command could not complete. */
export type Issue = 'invalidPath' | 'empty' | 'duplicate' | 'alreadyAdded' | 'busy' | 'offline' | 'denied'
  | 'writeFailed' | 'actionFailed' | 'forkRequiresOpen' | 'unavailable' | 'stale'

/** Outcome of a tree operation. */
export type Result = {
  readonly ok: true
} | {
  readonly ok: false
  readonly code: Issue
  readonly action?: Action
  readonly project?: ProjectId
  readonly reason?: string
  readonly failed?: readonly Id[]
}

/** Observable per-component state, including ephemeral interactions. */
export type TreeSnapshot = {
  /** Creation waits for the session list even though its button stays in the toolbar. */
  readonly canCreate: boolean
  readonly toolbar: readonly ('new' | 'search' | 'display' | 'showArchive')[]
  readonly state: TreeState
  readonly active?: Id
  readonly connection: Connection
  readonly rowCount: number
  readonly filtered: boolean
  readonly focus: TreeKey | null
  readonly projects: readonly TreeProject[]
  readonly canPick: boolean
  readonly search: {
    readonly query: string
  } | null
  readonly selection: {
    readonly count: number
  } | null
  readonly archivedCount: number
  readonly archive: null | {
    readonly project?: ProjectId | null
    readonly count: number
  }
  readonly matches: number
  readonly overflow: boolean
  readonly editing: null | {
    readonly key: TreeKey
    readonly text: string
    readonly error?: Issue
  }
  readonly confirmation: null | {
    readonly detach?: {
      readonly parent: Id
      readonly parentTitle: string | null
      readonly project: ProjectId | null
      readonly projectTitle: string | null
      readonly descendants: number
      readonly failed: boolean
    }
    readonly ids: readonly Id[]
    readonly titles: readonly string[]
    readonly project?: ProjectId
    readonly running: number
    readonly work: readonly string[]
  }
  readonly undo: {
    readonly hidden?: number
    readonly ids: readonly Id[]
    readonly titles: readonly string[]
  } | null
  readonly busy: readonly TreeKey[]
  readonly issue: Extract<Result, {
    readonly ok: false
  }> | null
}

/** One-time requests issued after publishing the snapshot. */
export type TreeEvent = { readonly type: 'detached'; readonly descendants: number; readonly id: Id; readonly title: string | null; readonly project: ProjectId | null } | {
  readonly type: 'reveal' | 'added'
  readonly key: TreeKey
  readonly index: number
} | {
  readonly type: 'notice'
  readonly reason: 'newUnsupported' | 'openUnsupported'
}
  | { readonly type: 'focusSearch' } | { readonly type: 'pickDirectory'; readonly replace?: ProjectId }

/** Detach an observer. */
export type Stop = () => void

/** One model shared across mounts of a component. */
export interface TreeModel {
  getSnapshot(): TreeSnapshot
  subscribe(listener: () => void): Stop
  onEvent(listener: (event: TreeEvent) => void): Stop
  /** Structural metadata in constant time, without constructing a display row. */
  rowInfo(index: number): { readonly key: TreeKey; readonly type: TreeRow['type']; readonly underProject: boolean } | undefined
  /** Unchanged rows retain identity across snapshots. The archive replaces the main list. */
  rows(start: number, endExclusive: number): readonly TreeRow[]
  indexOf(key: TreeKey): number
  menu(key: MenuTarget): readonly MenuGroup[]
  watchMenu(key: MenuTarget, listener: (groups: readonly MenuGroup[]) => void): Stop
  resolveMenu(key: MenuTarget): Promise<readonly MenuGroup[]>
  detail(key: TreeKey): Detail | undefined
  drag(key: TreeKey): Drag | undefined
  /** Resolve a pointer edge against this tab's current order. Stale and cross-group drops have no command. */
  reorderAt(source: TreeKey, target: TreeKey, edge: 'before' | 'after'): Extract<Command, { type: 'reorder' }> | undefined
  dispatch(command: Command): Promise<Result>
  dispose(): void
}

/** An immutable snapshot with invalidation notifications. */
export type Source<T> = { getSnapshot(): T; subscribe(listener: () => void): Stop }

/** Host work initiated by an accepted command. */
export type Effect =
  | { readonly type: 'detach'; readonly id: Id; readonly parent: Id; readonly stop: boolean }
| {
  readonly type: 'open'
  readonly id: Id
  readonly parent?: Id
  /** Where the tab's rule says, in a new card, or in a card the user named. */
  readonly mode: 'reuse' | 'new' | { readonly card: TreeCardId }
}
  | { readonly type: 'draft'; readonly project: ProjectId | null; readonly forkOf?: Id; readonly inNewCard?: true }
| {
  readonly type: 'resolveProject'
  readonly path: string
} | {
  readonly type: 'renameProject'
  readonly project: ProjectId
  readonly title: string
}
| {
  readonly type: 'rename'
  readonly id: Id
  readonly title: string
} | {
  readonly type: 'mark'
  readonly ids: readonly Id[]
  readonly unread: boolean
}
  | { readonly type: 'copy'; readonly text: string } | { readonly type: 'reveal'; readonly project: ProjectId; readonly path: string }
  | { readonly type: 'archive'; readonly ids: readonly Id[]; readonly project?: ProjectId; readonly stop: boolean }
| {
  readonly type: 'pin'
  readonly id: Id
} | {
  readonly type: 'unpin'
  readonly ids: readonly Id[]
} | {
  readonly type: 'orderPins'
  readonly visible: readonly Id[]
  readonly id: Id
  readonly before: Id | null
}
| {
  readonly type: 'restore'
  readonly ids: readonly Id[]
} | {
  readonly type: 'stop' | 'stopMembers' | 'stopTickets' | 'manageMembers'
  readonly id: Id
}
  | { readonly type: 'plugin'; readonly session: Id; readonly pluginId: string }
  | { readonly type: 'retry' }

/** Changed ids include only successful mutations. */
export type Receipt = { readonly ok: true; readonly changed?: readonly Id[]; readonly project?: ProjectId }
  | (Extract<Result, { readonly ok: false }> & { readonly changed?: readonly Id[]; readonly work?: readonly string[] })

/** First accepted message of a draft created by this tree. */
export type FirstSend = { readonly id: Id; readonly project: ProjectId | null; readonly forkOf?: Id }

/** Host operations and observable sources for one component. */
export interface Ports {
  readonly catalog: Source<Catalog>
  pluginActions(session: Id): readonly PluginAction[]
  runningWork?(session: TreeSession, runningAgents: number): readonly string[]
  watchPlugins?(session: Id, listener: (actions: readonly PluginAction[]) => void): Stop
  resolvePlugins?(session: Id): Promise<readonly PluginAction[]>
  readonly state: Source<TreeState>
  save(next: TreeState): Promise<Result>
  run(effect: Effect): Promise<Receipt>
  onFirstSend(listener: (sent: FirstSend) => void): Stop
}

/** Normalized keystroke scoped to the focused control. */
export type TreeKeyInput = {
  readonly code?: string
  readonly control?: boolean
  readonly commandId?: ShortcutCommandId | undefined
  readonly key: string
  readonly shift: boolean
  readonly primary: boolean
  readonly alt: boolean
  readonly composing: boolean
  readonly scope: 'search' | 'edit' | 'row' | 'tree'
}
