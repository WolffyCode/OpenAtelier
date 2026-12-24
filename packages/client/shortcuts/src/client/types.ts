/** Command contributions and immutable catalog values. */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { BindingIssue, NormalizedBinding, ShortcutConfigSnapshot, ShortcutEdit, ShortcutRevision, ShortcutSaveResult, ShortcutBinding, ShortcutCommandId, ShortcutPlatform, ShortcutProfile, ShortcutRuntime } from '../protocol.ts'

/** Local input owner resolved before an application command. */
export type ShortcutRegion = 'page' | 'editable' | 'terminal'
/** Synchronous DOM context; owners capture business targets in resolve(). */
export interface ShortcutContext {
  readonly source?: 'keyboard' | 'menu' | 'iframe' | 'webview'
  readonly region: ShortcutRegion
  readonly modal: string | null
  /** Original input element, or null when no document target is available. */
  readonly target: Element | null
}
/** A resolved action captures its target; failures remain the owner's responsibility. */
export type ShortcutResolution = { status: 'handled'; run(): void }
  | { status: 'blocked'; reason: string }
  | { status: 'pass' }
/** What running a command by id came to: it ran, its owner refused with a reason, or nothing took it. */
export type ShortcutRunResult = { status: 'handled' } | { status: 'blocked'; reason: string } | { status: 'pass' }
/** The groups of the list of shortcuts, by what the commands act on; `pointer` is what the mouse and trackpad do. */
export type ShortcutGroupId = 'canvas' | 'card' | 'chat' | 'files' | 'pointer'
/** Where the list of shortcuts puts a row. */
export interface ShortcutPlace {
  readonly group: ShortcutGroupId
  /** Rows of one group go by this, then by id. */
  readonly order: number
}
/** One command's labels, defaults, input ownership, and target resolver. */
export interface ShortcutCommand {
  readonly id: ShortcutCommandId
  readonly label: () => string
  readonly aliases: readonly string[]
  /** Its icon by name in the host's icon table, for lists of commands such as a command palette; none by default. */
  readonly icon?: string
  /** Its place in the list of shortcuts; without one it is listed after every group. */
  readonly place?: ShortcutPlace
  readonly defaults: Readonly<Partial<Record<ShortcutProfile, ShortcutBinding>>>
  readonly regions: readonly ShortcutRegion[]
  /**
   * Allowed modal identifiers for Web/Linux keyboard input and explicit menu actions;
   * Windows/macOS Desktop keyboard bindings take priority.
   */
  readonly modals: readonly string[]
  resolve(context: ShortcutContext): ShortcutResolution
}
/** JSON-compatible catalog row, shared by reference, tooltips, and controls. */
export interface ShortcutCatalogEntry {
  readonly id: ShortcutCommandId
  readonly label: string
  readonly aliases: readonly string[]
  /** The icon its command was registered with, if any. */
  readonly icon?: string
  /** The place its command was registered with, if any. */
  readonly place?: ShortcutPlace
  readonly keys: readonly string[]
  readonly aria: string | undefined
  readonly binding: NormalizedBinding | null
  readonly modified: boolean
  readonly conflicts: readonly ShortcutCommandId[]
  readonly issue: BindingIssue | null
}
/** Keyboard adapter input, with composition and local consumption already resolved. */
export interface ShortcutGesture {
  readonly code: string
  /** Second physical key currently held with code; matching ignores pair order. */
  readonly secondCode?: string
  readonly control: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly meta: boolean
  readonly repeat: boolean
  readonly composing: boolean
  readonly defaultPrevented: boolean
}
/** Local fixed input delivered after controls. */
export interface ShortcutFixedInput {
  readonly type: 'keydown'
  readonly gesture: ShortcutGesture
  readonly context: ShortcutContext
  consume(): void
}
/** Read-only input action contributed while its owning feature is mounted. */
export interface ShortcutFixedCommand {
  readonly id: ShortcutCommandId
  readonly label: () => string
  readonly keys: readonly string[]
  /**
   * The physical combinations reserved by this action, including individual steps of a sequence; none for what the
   * mouse does, which takes no combination from a command.
   */
  readonly bindings: readonly ShortcutBinding[]
  /** What the mouse does while `keys` are held, such as drag. */
  readonly motion?: () => string
  readonly group: 'application' | 'input' | 'menus' | 'approval'
  /** Its place in the list of shortcuts; without one it is listed after every group. */
  readonly place?: ShortcutPlace
}
/** Localized fixed-action row; its key sequence is not an editable binding. */
export interface ShortcutFixedCatalogEntry {
  readonly id: ShortcutCommandId
  readonly label: string
  readonly keys: readonly string[]
  readonly bindings: readonly NormalizedBinding[]
  readonly motion?: string
  readonly group: ShortcutFixedCommand['group']
  readonly place?: ShortcutPlace
}
/**
 * Takes the keys of an open dialog before any command does.
 * @param gesture - the press.
 * @param context - its input owner; `modal` is the dialog's own identifier.
 * @returns what to run; undefined leaves the press to commands that name the dialog, and else to the control it was made in.
 */
export type ModalKeys = (gesture: ShortcutGesture, context: ShortcutContext) => (() => void) | undefined
/** Feature-facing keyboard registry. */
export interface Shortcuts {
  /**
   * Give a dialog its own keys while it is the foreground modal, those of application commands included: an open dialog is
   * the innermost layer, on Desktop too, where native input otherwise reaches a command before the page. For the presses it
   * leaves, only commands that name the dialog in {@link ShortcutCommand.modals} run.
   * @param modal - the dialog's `data-shortcut-modal`; a second registration for it throws.
   * @param keys - takes or leaves each press.
   * @returns disposer giving the keys back.
   */
  registerModalKeys(modal: string, keys: ModalKeys): () => void
  readonly runtime: ShortcutRuntime
  readonly platform: ShortcutPlatform
  readonly catalog: ObservableSnapshot<readonly ShortcutCatalogEntry[]>
  readonly config: ObservableSnapshot<ShortcutConfigSnapshot>
  readonly fixedCatalog: ObservableSnapshot<readonly ShortcutFixedCatalogEntry[]>
  /**
   * Contribute one fixed action and reserve its keys against editable bindings.
   * @param command - owner-localized name, group, readable keys, and reserved physical combinations.
   * @returns idempotent disposer removing the fixed row.
   */
  registerFixed(command: ShortcutFixedCommand): () => void
  /**
   * Observe locally arbitrated input and interaction resets for fixed sequences.
   * @param listener - owner handler; composing or consumed input must not trigger actions.
   * @returns disposer releasing the handler.
   */
  observeFixedInput(listener: (input: ShortcutFixedInput) => void): () => void
  /**
   * Describe a candidate using the device's physical-key and reservation rules; invalid codes throw.
   * @param binding - candidate combination, or null for an unbound command.
   * @returns canonical binding, visible keys, rejection reason, and overlapping editable/fixed command IDs.
   */
  describeBinding(binding: ShortcutBinding | null): {
    binding: NormalizedBinding | null
    keys: readonly string[]
    issue: BindingIssue | null
    conflicts: readonly ShortcutCommandId[]
  }
  /**
   * The combination a command has while the user has not changed it, on this device.
   * @param id - registered command.
   * @returns the default; null without one, and for an unknown id.
   */
  defaultBinding(id: ShortcutCommandId): NormalizedBinding | null
  /** Read the preferences again, after they were repaired outside the application. */
  reload(): void
  /** Open the preference file in the user's editor; undefined where preferences are no file, as on the web. */
  readonly openFile: (() => Promise<void>) | undefined
  /**
   * Save a reviewed edit; failures preserve both accepted preferences and the caller's draft.
   * @param edit - set, clear, take, reset, or reset-all operation.
   * @param revision - accepted revision reviewed by the user.
   * @returns persistence outcome and current accepted configuration.
   * @throws when publishing the accepted command catalog fails.
   */
  edit(edit: ShortcutEdit, revision: ShortcutRevision): Promise<ShortcutSaveResult>
  /**
   * Suppress native menu accelerators while the recording layer owns keyboard input; reject if Desktop cannot acknowledge it.
   * @param active - whether the recording layer is mounted.
   * @returns completion of the native interception update.
   */
  recording(active: boolean): Promise<void>
  /**
   * Request closure of the Desktop window using the currently accepted shortcut revision.
   * @returns completion of the native request; rejects outside Desktop or when the bridge request fails.
   */
  closeWindow(): Promise<void>
  /**
   * Register a command; duplicate ids and overlapping default bindings throw.
   * @param command - feature-owned labels, defaults, and target resolver.
   * @returns disposer removing the binding and catalog entry.
   */
  register(command: ShortcutCommand): () => void
  /**
   * Run a registered command by id, as its native menu item does, so a command list can offer every command.
   * @param id - registered command.
   * @param context - the caller's input owner and modal; the command resolves it as a menu selection.
   * @returns handled after it ran, the owner's reason when blocked, or pass when unknown, outside its modals, or passed.
   */
  run(id: ShortcutCommandId, context: ShortcutContext): ShortcutRunResult
}
