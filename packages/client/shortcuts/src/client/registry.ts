/** Command registration, normalized default bindings, and synchronous dispatch. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindingIssue, bindingKey, effectiveShortcuts, initialShortcutConfig, isWebBindingAllowed, normalizeBinding, overlappingBindings, presentBinding, resolveShortcutDefault } from '../protocol.ts'
import type { SpokenKeyNames } from '../protocol.ts'
import type { NormalizedBinding, ShortcutCommandId, ShortcutConfigSnapshot, ShortcutDefinition, ShortcutPlatform, ShortcutRuntime } from '../protocol.ts'
import type { ModalKeys, ShortcutCatalogEntry, ShortcutCommand, ShortcutContext, ShortcutGesture,
  ShortcutFixedCommand, ShortcutFixedCatalogEntry, ShortcutRunResult } from './types.ts'

/** Dispatch consumption is independent of later business-operation success. */
type ShortcutDispatch = { status: 'handled'; commandId: ShortcutCommandId }
  | { status: 'blocked'; commandId: ShortcutCommandId; reason: string }
  /** The foreground dialog's own keys took it. */
  | { status: 'modal' }
  | { status: 'pass' }

/** Application command registry; adapters own event listeners, feature plugins own actions. */
export class ShortcutRegistry {
  private readonly commands = new Map<ShortcutCommandId, ShortcutCommand>()
  private readonly fixedCommands = new Map<ShortcutCommandId, ShortcutFixedCommand>()
  private readonly conflicts = new Map<string, ShortcutCommand>()
  private readonly bindings = new Map<string, ShortcutCommand>()
  private readonly modalKeys = new Map<string, ModalKeys>()
  private readonly state
  /** Effective localized rows derived from the accepted configuration. */
  readonly catalog
  /** Accepted preferences and visible read diagnostics. */
  readonly config
  /** Fixed local operations whose owning plugins are mounted. */
  readonly fixedCatalog = createSnapshotStore<readonly ShortcutFixedCatalogEntry[]>([])

  /**
   * @param runtime - the receiving shell.
   * @param platform - the receiving device.
   * @param config - the configuration accepted first.
   * @param keyNames - keycaps written as words in the language shown now, read at each refresh.
   */
  constructor(readonly runtime: ShortcutRuntime, readonly platform: ShortcutPlatform,
    config: ShortcutConfigSnapshot = { ...initialShortcutConfig(), status: 'ready' },
    private readonly keyNames: () => SpokenKeyNames = () => ({})) {
    this.state = createSnapshotStore<{ catalog: readonly ShortcutCatalogEntry[]; config: ShortcutConfigSnapshot }>({ catalog: [], config })
    this.catalog = { getSnapshot: () => this.state.getSnapshot().catalog,
      subscribe: (listener: () => void) => this.state.subscribe(listener) }
    this.config = { getSnapshot: () => this.state.getSnapshot().config,
      subscribe: (listener: () => void) => this.state.subscribe(listener) }
  }

  /**
   * Return the serializable active catalog for storage validation.
   * @returns definitions without callbacks or localized labels.
   */
  definitions(): readonly ShortcutDefinition[] {
    return [...[...this.commands.values()].map(({ id, defaults }) => ({ id, defaults })),
      ...[...this.fixedCommands.values()].flatMap(({ id, bindings: [first, ...rest] }) =>
        first === undefined ? [] : [{ id, defaults: {}, fixed: [first, ...rest] as const }])]
  }

  /**
   * The combination a command has while the user has not changed it.
   * @param id - registered command.
   * @returns the default of this device; null without one, and for an unknown id.
   */
  defaultBinding(id: ShortcutCommandId): NormalizedBinding | null {
    const command = this.commands.get(id)
    const binding = command === undefined ? undefined : resolveShortcutDefault(command, this.runtime, this.platform)
    return binding === undefined ? null : normalizeBinding(binding, this.platform)
  }

  /**
   * Give a dialog its own keys.
   * @param modal - the dialog's `data-shortcut-modal`.
   * @param keys - takes or leaves each press while it is the foreground modal.
   * @returns idempotent disposer giving the keys back.
   */
  registerModalKeys(modal: string, keys: ModalKeys): () => void {
    if (this.modalKeys.has(modal)) throw /* plain-error: Two dialogs with one identifier are a mistake in the code. */ new Error(`Duplicate modal keys: ${modal}`)
    this.modalKeys.set(modal, keys)
    return () => { if (this.modalKeys.get(modal) === keys) this.modalKeys.delete(modal) }
  }

  /**
   * Offer a press to the foreground modal's own keys.
   * @param gesture - normalized DOM/native input facts.
   * @param context - synchronous input and modal owner.
   * @param consume - adapter's preventDefault, called before the dialog acts.
   * @returns whether the dialog took it.
   */
  dispatchToModal(gesture: ShortcutGesture, context: ShortcutContext, consume: () => void): boolean {
    if (gesture.defaultPrevented || gesture.composing || context.modal === null) return false
    const run = this.modalKeys.get(context.modal)?.(gesture, context)
    if (run === undefined) return false
    consume()
    run()
    return true
  }

  /**
   * Register a read-only input action whose keys cannot be assigned to editable commands.
   * @param command - owner-localized action and readable sequence.
   * @returns idempotent disposer removing its reference row.
   */
  registerFixed(command: ShortcutFixedCommand): () => void {
    if (this.fixedCommands.has(command.id) || this.commands.has(command.id)) throw new Error(`Duplicate shortcut command: ${command.id}`)
    for (const binding of command.bindings) normalizeBinding(binding, this.platform)
    this.fixedCommands.set(command.id, command)
    this.refreshLabels()
    return () => {
      if (this.fixedCommands.get(command.id) !== command) return
      this.fixedCommands.delete(command.id)
      this.refreshLabels()
    }
  }

  private refreshFixedLabels(): void {
    this.fixedCatalog.set([...this.fixedCommands.values()].map(command => ({
      id: command.id, label: command.label(), keys: command.keys, group: command.group,
      ...command.motion === undefined ? {} : { motion: command.motion() },
      ...command.place === undefined ? {} : { place: command.place },
      bindings: command.bindings.map(binding => normalizeBinding(binding, this.platform)),
    })))
  }

  /**
   * Publish accepted preferences and all derived labels atomically.
   * @param config - storage owner's latest accepted snapshot.
   */
  configure(config: ShortcutConfigSnapshot): void {
    const current = this.config.getSnapshot()
    if (config.revision === current.revision && config.status === current.status && config.error === current.error) return
    this.refreshLabels(config)
  }

  /**
   * Register atomically after checking defaults for all supported platforms and shells.
   * @param command - feature-owned command definition.
   * @returns idempotent disposer removing both matching and catalog entries.
   */
  register(command: ShortcutCommand): () => void {
    if (this.commands.has(command.id) || this.fixedCommands.has(command.id)) throw new Error(`Duplicate shortcut command: ${command.id}`)
    for (const runtime of ['desktop', 'web'] as const) {
      for (const platform of ['macos', 'windows', 'linux'] as const) {
        const candidate = resolveShortcutDefault(command, runtime, platform)
        if (candidate === undefined) continue
        const binding = normalizeBinding(candidate, platform)
        if (runtime === 'web' && !isWebBindingAllowed(binding, platform)) {
          throw new Error(`Unsupported Web shortcut: ${command.id}`)
        }
        if (bindingIssue(binding, runtime, platform) !== null) throw new Error(`Reserved shortcut default: ${command.id}`)
        for (const existing of this.commands.values()) {
          const other = resolveShortcutDefault(existing, runtime, platform)
          if (other !== undefined && overlappingBindings(binding, normalizeBinding(other, platform))) {
            throw new Error(`Conflicting shortcut defaults: ${command.id} and ${existing.id} (${runtime}:${platform})`)
          }
        }
      }
    }
    this.commands.set(command.id, command)
    this.refreshLabels()
    return () => {
      if (this.commands.get(command.id) !== command) return
      this.commands.delete(command.id)
      this.refreshLabels()
    }
  }

  /**
   * Recompute effective bindings when preferences, commands, or locale change.
   * @param config - accepted configuration, defaulting to the current snapshot.
   */
  refreshLabels(config: ShortcutConfigSnapshot = this.config.getSnapshot()): void {
    this.bindings.clear()
    this.conflicts.clear()
    const rows = effectiveShortcuts(this.definitions(), config.document, this.runtime, this.platform)
    const spoken = this.keyNames()
    const catalog = rows.map((row) => {
      const command = this.commands.get(row.id) as ShortcutCommand
      const enabled = config.status !== 'loading' && row.issue === null && row.conflicts.length === 0
      if (enabled && row.binding !== null) this.bindings.set(bindingKey(row.binding), command)
      if (config.status !== 'loading' && row.issue === null && row.conflicts.length > 0 && row.binding !== null) {
        this.conflicts.set(bindingKey(row.binding), command)
      }
      const shown = presentBinding(row.binding, this.platform, spoken)
      return { ...row, label: command.label(), aliases: command.aliases,
        ...command.icon === undefined ? {} : { icon: command.icon },
        ...command.place === undefined ? {} : { place: command.place },
        ...shown,
        aria: enabled ? shown.aria : undefined }
    })
    this.state.set({ config, catalog })
    this.refreshFixedLabels()
  }

  /**
   * Run a command by id, as a native menu selection or a command list does, independently of its optional key binding.
   * @param id - registered product command.
   * @param context - live input owner and modal state.
   * @returns handled after it ran, the owner's reason when blocked, or pass when unknown, outside its modals, or passed.
   */
  run(id: ShortcutCommandId, context: ShortcutContext): ShortcutRunResult {
    const command = this.commands.get(id)
    if (command === undefined || (context.modal !== null && !command.modals.includes(context.modal))) return { status: 'pass' }
    const result = command.resolve({ ...context, source: 'menu' })
    if (result.status !== 'handled') return result
    result.run()
    return { status: 'handled' }
  }

  /**
   * Windows/macOS Desktop bindings override local regions and modal controls independently of their configuration source,
   * except those of a dialog with keys of its own.
   * @param gesture - normalized DOM/native input facts.
   * @param context - synchronous input and modal owner.
   * @param consume - adapter's preventDefault, called before business execution.
   * @returns handled, blocked with a reason, or pass for local/system input.
   */
  dispatch(gesture: ShortcutGesture, context: ShortcutContext, consume: () => void): ShortcutDispatch {
    if (gesture.defaultPrevented || gesture.composing) return { status: 'pass' }
    if (this.dispatchToModal(gesture, context, consume)) return { status: 'modal' }
    const modifiers = (['control', 'alt', 'shift', 'meta'] as const).filter(value => gesture[value])
    const pairKey = bindingKey({ code: gesture.code, modifiers,
      ...(gesture.secondCode === undefined ? {} : { secondCode: gesture.secondCode }) })
    const key = this.bindings.has(pairKey) || this.conflicts.has(pairKey) ? pairKey : bindingKey({ code: gesture.code, modifiers })
    const command = this.bindings.get(key) ?? this.conflicts.get(key)
    const hasOwnKeys = context.modal !== null && this.modalKeys.has(context.modal)
    const priority = this.runtime === 'desktop' && (this.platform === 'windows' || this.platform === 'macos') && !hasOwnKeys
    if (command === undefined || (!priority && !command.regions.includes(context.region))) return { status: 'pass' }
    if (!priority && context.region === 'terminal' && gesture.control && !gesture.meta && !gesture.alt && !gesture.shift
      && (gesture.code === 'KeyW' || gesture.code === 'KeyR')) return { status: 'pass' }
    if (!this.bindings.has(key)) {
      consume()
      return { status: 'blocked', commandId: command.id, reason: 'conflict' }
    }
    if (!priority && context.modal !== null && !command.modals.includes(context.modal)) {
      consume()
      return { status: 'blocked', commandId: command.id, reason: 'modal' }
    }
    const resolution = command.resolve(context)
    if (resolution.status === 'pass') return resolution
    consume()
    if (resolution.status === 'blocked') return { ...resolution, commandId: command.id }
    if (!gesture.repeat) resolution.run()
    return { status: 'handled', commandId: command.id }
  }
}
