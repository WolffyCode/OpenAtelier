/** Snapshot and command vocabulary for the conversation composer. */
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ConfigOption, ModeLevel, SupplierEntry as DirectorySupplier } from '@openatelier/agent-contracts/public'
import type { PlannedMove } from '@openatelier/chat-agent-sessions/client/service'
import type { CliStep } from './hold.ts'

/** Per-model effort choices, in increasing order. */
export type ModelChoice = Item & {
  readonly strengths?: readonly Item[]
  readonly defaultStrengthId?: string
  /** Tokens a conversation on it may hold, where the user or the CLI says so. */
  readonly contextWindow?: number
}

/** What the Host found wrong with a connection. */
export type SupplierTrouble = NonNullable<DirectorySupplier['problem']>

/** One configured connection and its own model namespace. */
export type SupplierEntry = Item & {
  readonly official: boolean
  readonly models: readonly ModelChoice[]
  readonly defaultModelId?: string
  /** Turned off in the settings: only the conversation that is on it still shows it. */
  readonly isUnlisted?: true
  readonly trouble?: SupplierTrouble
  /** The line that signs in to it, where it is certain. */
  readonly signIn?: string
  /** It keeps its conversations elsewhere, so that one that moves there is handed over as text. */
  readonly isElsewhere?: true
}

/** Ordered model selector columns. */
export type Column = 'cli' | 'supplier' | 'model' | 'strength'

/** A provider-qualified selection, including an optional mode and effort. */
export type Choice = {
  readonly cliId: string
  readonly supplierId: string
  readonly modelId?: string
  readonly strengthId?: string
  readonly modeId?: string
}

/** Display metadata owned by the contributing catalog. */
export type Item = { readonly id: string; readonly label: string; readonly detail?: string; readonly icon?: string }

/** Selection follows the cursor while browsing. */
export type Row = Item & {
  readonly isSelected: boolean
  readonly isDisabled: boolean
  readonly notConnected?: true
  readonly problem?: string
  readonly official?: boolean
  /** The connection every new conversation starts on. */
  readonly isDefault?: true
  readonly trouble?: SupplierTrouble
  readonly contextWindow?: number
}

/** Danger and explicit acknowledgement are independent preset policies. */
export type Mode = Item & {
  readonly level?: ModeLevel
  readonly isSelected: boolean
  /** The detail tells it from the others of its name, so the menu shows it with the name. */
  readonly showsDetail?: true
  readonly dangerous: boolean
  readonly requiresConfirmation: boolean
}

/** Toolbar values. Level is zero-based or -1 when no effort matches. */
export type Chosen = {
  readonly cli: Item & { readonly isDisabled: boolean; readonly problem?: string }
  readonly supplier: Item & {
    readonly kind: 'official' | 'custom' | 'missing'
    /** The CLI's own account, whatever its state. */
    readonly isOfficial: boolean
  }
  readonly model: Item | null
  readonly isModelLoading: boolean
  /** Low to high. Row and bar indices start at zero. */
  readonly strengths: readonly Item[]
  readonly level: number
  readonly mode: Mode | null
}

/** One surface’s browsing path and filtered rows. */
export type Picker = {
  readonly column: Column
  readonly path: Choice
  readonly rows: Readonly<Record<Column, readonly Row[]>>
  /**
   * `otherSupplier`: at once, and the history goes to a connection that has not seen it. `handover`: with the next message,
   * which another agent or connection answers. `signIn`: nothing before somebody signs in there.
   */
  readonly applies: 'draft' | 'nextTurn' | 'otherSupplier' | 'handover' | 'signIn'
  /** For `handover`, what it says of it. */
  readonly handover?: HandoverNote
  /** For `signIn`, the way there. */
  readonly signIn?: CliStep
}

/** What the user has to know before somebody else goes on with a conversation. */
export type HandoverNote = {
  /** A CLI, or a connection of the same one. An agent's own account has no name of its own. */
  readonly name: string
  readonly isOfficial: boolean
  readonly icon?: string
  /** Work the one before left running, which nobody looks after any more. */
  readonly tasks: number
  /** The mode it starts in, where there is none like the one before. */
  readonly stricterMode?: string
}

/** A conversation about to go to somebody else, or that could not. */
export type Handover = HandoverNote & {
  /** As `PlannedMove.phase`. */
  readonly phase: PlannedMove['phase']
  /** Who it is with now. */
  readonly from: string
  /** The message that waits to take it there; empty for one of images only. */
  readonly waiting?: string
  /** A waiting message only comes back into an empty composer. */
  readonly canTakeBack: boolean
  /** It failed because nobody is signed in there, and this is the way to it. */
  readonly signIn?: CliStep
  readonly reason?: string
}

/** An outstanding interaction takes precedence over running. */
export type Phase = 'draft' | 'idle' | 'running' | 'awaiting'

/** Reachability of a host known to the browser. */
export type Computer = { readonly id: string; readonly name: string; readonly isLocal: boolean; readonly online: boolean }

/** A directory in the workspace list. */
export type Project = { readonly id: string; readonly name: string; readonly path: string }

/** A null project means chat without a project. */
export type Location = {
  readonly host: Computer | null
  readonly hosts: readonly Computer[]
  readonly project: Project | null
  /** Further directories a running conversation may work in. */
  readonly directories?: readonly string[]
  readonly groups: readonly { readonly parent: string; readonly projects: readonly Project[] }[]
  readonly canChange: boolean
}

/**
 * Intent handled by the surface that draws the composer, which holds the conversation's Workspace picker (the
 * composer bar's `workspace`, ui-conversation's ComposerWorkspacePicker): `project` calls its `pick(id)`, which shows
 * that Workspace's blank Session and takes the draft along; `other` opens the `workspace.picker` Factory with
 * `addOnly` and picks the Workspace it creates the same way.
 */
export type LocationRequest = {
  readonly kind: 'project'
  readonly id: WorkspaceId
} | {
  readonly kind: 'other'
}

/** An action or readiness hint rendered by the view. */
export type HintAction = 'send' | 'newline' | 'steer' | 'queue' | 'queueFor' | 'requeue' | 'stop' | 'cliLoading' | 'cliMissing'

/** A null key denotes an unbound hint. */
export type Hint = {
  readonly placeholder: 'draft' | 'live'
  readonly parts: readonly { readonly key: Key | null; readonly action: HintAction }[]
}

/** Text to insert into an empty project draft without sending. */
export type QuickStart = {
  readonly id: 'structure' | 'changes' | 'fix' | 'tests'
}

/** Context estimates and durable totals. Missing metrics stay absent. */
export type ContextUsage = {
  readonly used: number
  readonly max: number
  readonly percent: number
  readonly level: 'normal' | 'filling' | 'full'
  readonly turn: { readonly systemTokens?: number; readonly toolsTokens?: number; readonly messageTokens?: number }
  readonly session: {
    readonly model?: string
    readonly turns?: number
    readonly tokensPerSecond?: number
    readonly steps?: number
    readonly tokens?: number
    readonly cacheHitPercent?: number
    readonly cost?: { readonly amount: number; readonly currency: string }
  }
}

/** One value of an {@link AgentSwitch}. */
export interface SwitchValue { readonly value: string; readonly name: string; readonly description?: string }

/** A value for a switch, of the switch's own type. */
export type SwitchChange = string | boolean | readonly string[]

/** What an agent lets the user set beyond model and mode, drawn by its type. */
export type AgentSwitch = {
  readonly id: string
  /** `own` is described by the agent itself; the interface has the words for the others. */
  readonly kind: 'own' | 'persona' | 'fallback'
  readonly name: string
  readonly description: string
  /** What an `own` one is for, where the interface has a place for it: one to plan first also shows on the toolbar. */
  readonly category?: ConfigOption['category']
  /** Not known here, so it may be one that lets the agent do more: the user confirms a change of it. */
  readonly asksFirst?: true
  /** Settled when the conversation started; it is only shown. */
  readonly isFixed?: true
} & (
  | { readonly type: 'boolean'; readonly currentValue: boolean }
  /**
   * An empty value stands for none. `fileMode` is a mode the chosen value asks for in vain, `unasked` names the options
   * that may act without asking when a conversation hands work to them, chosen here or not.
   */
  | { readonly type: 'select'; readonly currentValue: string; readonly options: readonly SwitchValue[]; readonly fileMode?: string; readonly unasked?: readonly string[] }
  /** Any of the options, in the order they were chosen. */
  | { readonly type: 'order'; readonly currentValue: readonly string[]; readonly options: readonly SwitchValue[] }
)

/** One allowance of the account a conversation runs on. */
export type Allowance = {
  readonly name: string
  /** From 0 to 100. */
  readonly usedPercent: number
  /** Milliseconds since the epoch. */
  readonly resetsAt?: number
}

/** Stable between observable changes. Shared choices and view-local browsing. */
export type Snapshot = {
  readonly phase: Phase
  readonly location: Location
  readonly quickStarts: readonly QuickStart[]
  readonly hint: Hint
  readonly context: ContextUsage | null
  readonly canEdit: boolean
  readonly queueKey: Key
  readonly readiness: 'loading' | 'ready' | 'none'
  readonly clis: readonly Row[]
  readonly current: Choice | null
  /** What the next message runs with instead, once it took the conversation there. */
  readonly staged: Choice | null
  readonly handover: Handover | null
  readonly chosen: Chosen | null
  readonly modes: readonly Mode[]
  readonly picker: Picker | null
  readonly isModeMenuOpen: boolean
  /** What else the agent lets the user set about this conversation now. */
  readonly switches: readonly AgentSwitch[]
  /** The conversation is being given another directory: nothing can be set or sent until that is through. */
  readonly isChangingDirectory: boolean
  /** The first message is on its way with what was chosen: that shows, and stays as it is. */
  readonly isStarting: boolean
  /** Includes drafts. False locks all four segments and the mode menu. */
  readonly canConfigure: boolean
  /** False locks {@link switches}. */
  readonly canSetSwitches: boolean
  readonly canRefresh: boolean
  readonly isRefreshing: boolean
  readonly isSaving: boolean
  readonly error: ComposerError | null
}

/** A platform-neutral chord with composition and auto-repeat information. */
export type Key = {
  readonly key: string
  readonly ctrl?: boolean
  readonly shift?: boolean
  readonly meta?: boolean
  readonly alt?: boolean
  readonly composing?: boolean
  readonly repeat?: boolean
}

/** Failures surfaced above the composer. Delivery errors belong to DSH. */
export type ComposerError = { readonly kind: 'model' | 'refresh' | 'mode'; readonly message: string }

/** One mounted surface. Disposing it drops its listeners, not the Session draft. */
export interface ComposerModel {
  getSnapshot(): Snapshot
  subscribe(listener: () => void): () => void
  toggle(column: Column): void
  close(): void
  showModes(isOpen: boolean): void
  /** Open the settings on the CLI being looked at. */
  manage(): void
  pick(column: Column, id: string): void
  pickerKey(key: Key): boolean
  selectMode(id: string, confirmed?: boolean): void
  /** Follow this card's pending or committed workspace selection. */
  setWorkspace(id: string | undefined): void
  selectProject(id: string | null): void
  chooseOtherDirectory(): void
  onLocationRequest(listener: (request: LocationRequest) => void): () => void
  applyQuickStart(id: string, prompt: string): void
  /** Leave the conversation where it is. A message that waits to take it away goes back into the composer. */
  cancelSwitch(): void
  /** Have the next message try again to take the conversation there. */
  retrySwitch(): void
  /** Take the message that waits to take the conversation away back into the composer, or remove it. */
  changeWaiting(how: 'edit' | 'remove'): void
  refresh(): Promise<void>
  /**
   * Give one of the {@link Snapshot.switches} another value.
   * @param id - the switch.
   * @param value - a value of its own type.
   */
  setSwitch(id: string, value: SwitchChange): void
  /**
   * Ask what is left of the account's allowances. Empty while no conversation runs on the account, undefined where there
   * is none to ask about.
   */
  allowances(): Promise<readonly Allowance[] | undefined>
  dispose(): void
}


/** The delivery backend owns configuration and new-session acknowledgement. */
export interface Conversation {
  configure?(choice: Choice): Promise<void>
}


/** Agent capabilities and reported options for the model picker. */
export type AgentEntry = Item & {
  /** The user turned it off: only the conversations it has go on with it. */
  readonly isUnlisted?: true
  readonly availability: 'ready' | 'unavailable' | 'not-connected'
  readonly login: 'authenticated' | 'not-applicable' | 'unknown'
  readonly capabilities: readonly 'configure'[]
  readonly suppliers?: readonly SupplierEntry[]
  readonly models: readonly ModelChoice[]
  readonly modes: readonly Mode[]
  readonly defaultModeId?: string
  /** The connection every new conversation starts on, whatever was picked last. */
  readonly defaultSupplierId?: string
}
