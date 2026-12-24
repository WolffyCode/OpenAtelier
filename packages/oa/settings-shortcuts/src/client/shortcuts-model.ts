/**
 * What the shortcuts page shows and does: the rows in their groups, the one whose key is being changed, what is searched
 * for, and what could not be saved. The page draws {@link ShortcutsView} and sends back what the user does; every rule
 * about which combination a command may have is here.
 * @module
 */
import type {
  ShortcutBinding, ShortcutCatalogEntry, ShortcutCommandId, ShortcutFixedCatalogEntry, ShortcutGroupId, Shortcuts,
} from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { keycapsOf, matchesTyped, typedKeysOf, type KeyPress, type TypedKeys } from './key-press.ts'
import type { ShortcutsLocaleKey } from './locales.ts'
import { reservedUse } from './reserved-keys.ts'

/** A group of the page: those commands name, and the one for commands that name none. */
export type ShownGroupId = ShortcutGroupId | 'other'

/** What a row says under its name. */
export interface RowNote {
  readonly tone: 'hint' | 'warn' | 'bad'
  readonly text: string
  /** The note offers to save again. */
  readonly canRetry: boolean
}

/** One row of the page. */
export interface ShortcutRow {
  readonly id: ShortcutCommandId
  readonly label: string
  /** One entry per keycap; empty without a key. */
  readonly keys: readonly string[]
  /** What the mouse does while the keys are held. */
  readonly motion?: string
  /** The keys cannot be changed. */
  readonly isFixed: boolean
  readonly isModified: boolean
  /** The keys the command has when it is not changed. */
  readonly defaultKeys: readonly string[]
  /** It has the combination another row is asking for. */
  readonly isAskedFor: boolean
  readonly note?: RowNote
  /** Its key is being changed. */
  readonly recording?: {
    /** What the frame shows: the keys held or asked for, or while none is the ones it has. */
    readonly keys: readonly string[]
    /** The frame shows keys just pressed. */
    readonly isLive: boolean
    /** The combination belongs to another command, and the user is to say what to do. */
    readonly hasClash: boolean
  }
}

/** One group with its rows. */
export interface ShortcutGroupView {
  readonly id: ShownGroupId
  readonly label: string
  readonly rows: readonly ShortcutRow[]
  readonly isModified: boolean
}

/** Everything the page draws. */
export interface ShortcutsView {
  readonly groups: readonly ShortcutGroupView[]
  readonly query: string
  /** A combination as it may be typed to find it: by its symbols and in words. */
  readonly example: { readonly symbols: string; readonly words: string }
  /** The next combination pressed is what to look for. */
  readonly isFinding: boolean
  readonly modifiedCount: number
  /** The question whether to restore every default is open. */
  readonly isAskingReset: boolean
  readonly hasResetFailed: boolean
  /** Nothing can be changed: the preferences are not read yet, or cannot be. */
  readonly isLocked: boolean
  /** Why the preferences cannot be read. */
  readonly broken?: { readonly title: string; readonly canOpenFile: boolean }
}

/** What the model asks of the application. */
export interface ShortcutsModelPorts {
  readonly shortcuts: Pick<Shortcuts, 'platform' | 'catalog' | 'fixedCatalog' | 'config' | 'describeBinding' | 'defaultBinding'
    | 'edit' | 'recording' | 'reload' | 'openFile'>
  readonly t: (key: ShortcutsLocaleKey, params?: Record<string, string | number>) => string
  /** The interface language, for lists of keys and names. */
  readonly language: () => string
}

const GROUPS: readonly ShownGroupId[] = ['canvas', 'card', 'chat', 'files', 'other', 'pointer']

type Combination = Pick<ShortcutBinding, 'code' | 'modifiers'>

interface Recording {
  readonly id: ShortcutCommandId
  readonly held: readonly string[]
  readonly refusal?: string
  readonly clash?: { readonly binding: Combination; readonly keys: readonly string[]; readonly owners: readonly ShortcutCommandId[] }
}

/** The combination a command was to have when saving failed; null for none. */
interface FailedSave {
  readonly id: ShortcutCommandId
  readonly binding: Combination | null
}

/** A command or a fixed action, as the service lists it. */
type ListedShortcut = ShortcutCatalogEntry | ShortcutFixedCatalogEntry

const isEditable = (entry: ListedShortcut): entry is ShortcutCatalogEntry => 'modified' in entry

function byPlace(left: ListedShortcut, right: ListedShortcut): number {
  return (left.place?.order ?? 0) - (right.place?.order ?? 0) || left.id.localeCompare(right.id)
}

/** The state of the page in one window. */
export class ShortcutsModel {
  readonly view: HostObservable<ShortcutsView>
  private readonly shown: SnapshotStore<ShortcutsView>
  private query = ''
  /** The commands using the combination pressed to look for; undefined while the search is typed. */
  private found: ReadonlySet<ShortcutCommandId> | undefined
  private isFinding = false
  private recording: Recording | undefined
  private failed: FailedSave | undefined
  private isAskingReset = false
  private hasResetFailed = false
  private isCapturing = false

  /** @param ports - the shortcut service and the page's copy. */
  constructor(private readonly ports: ShortcutsModelPorts) {
    this.shown = createSnapshotStore(this.draw())
    this.view = this.shown
  }

  /**
   * Keep the view in step with the service.
   * @returns stop.
   */
  follow(): () => void {
    const { catalog, fixedCatalog } = this.ports.shortcuts
    const releases = [catalog, fixedCatalog].map(source => source.subscribe(() => { this.refresh() }))
    this.refresh()
    return () => { for (const release of releases) release() }
  }

  /**
   * List only what a name or a combination matches.
   * @param query - what is typed; blank lists everything.
   */
  search(query: string): void {
    this.query = query
    this.found = undefined
    this.refresh()
  }

  /** Wait for a combination to look for, or stop waiting. */
  readonly toggleFinding = (): void => {
    this.isFinding = !this.isFinding
    this.recording = undefined
    this.query = ''
    this.found = undefined
    this.refresh()
  }

  /**
   * Change the key of a command, or stop when it is being changed already.
   * @param id - the command.
   */
  record(id: ShortcutCommandId): void {
    const isStopping = this.recording?.id === id && this.recording.clash === undefined
    this.recording = isStopping ? undefined : { id, held: [] }
    this.isFinding = false
    this.failed = undefined
    this.refresh()
  }

  /** Stop changing a key and looking for one; what the command has stays. */
  readonly cancel = (): void => {
    this.recording = undefined
    this.isFinding = false
    this.refresh()
  }

  /** Forget the combination that clashed and wait for another. */
  readonly recordAgain = (): void => {
    if (this.recording !== undefined) this.record(this.recording.id)
  }

  /** Give the command the combination it clashed over; its owners are left without a key. */
  readonly take = (): void => {
    const recording = this.recording
    if (recording?.clash === undefined) return
    void this.save({ id: recording.id, binding: recording.clash.binding }, recording.clash.owners)
  }

  /**
   * Give a command its default combination again.
   * @param id - the command.
   */
  restore(id: ShortcutCommandId): void {
    this.isFinding = false
    this.assign(id, this.ports.shortcuts.defaultBinding(id))
  }

  /** Save again what could not be saved. */
  readonly retry = (): void => {
    if (this.failed !== undefined) this.assign(this.failed.id, this.failed.binding)
  }

  /** Ask whether to restore every default. */
  readonly askReset = (): void => {
    this.cancel()
    this.isAskingReset = true
    this.refresh()
  }

  /** Answer that question: restore them. */
  readonly confirmReset = (): void => {
    this.dismissReset()
    void this.resetAll()
  }

  /** Answer that question: leave everything as it is. */
  readonly dismissReset = (): void => {
    this.isAskingReset = false
    this.refresh()
  }

  /** Read the preferences again. */
  readonly reload = (): void => { this.ports.shortcuts.reload() }

  /** Open the preference file. */
  readonly openFile = (): void => {
    this.ports.shortcuts.openFile?.().catch((error: unknown) => { console.warn('shortcuts: could not open the file', error) })
  }

  /** The page is no longer shown: only what is saved stays. */
  leave(): void {
    this.query = ''
    this.found = undefined
    this.failed = undefined
    this.isAskingReset = false
    this.hasResetFailed = false
    this.cancel()
  }

  /**
   * Take a key going down.
   * @param press - the key.
   * @returns whether the page took it; otherwise it goes on to whatever has the keyboard.
   */
  press(press: KeyPress): boolean {
    const isWaiting = this.isFinding || (this.recording !== undefined && this.recording.clash === undefined)
    const isEscape = press.code === 'Escape' && press.modifiers.length === 0
    if (isEscape && (isWaiting || this.recording !== undefined)) {
      this.cancel()
      return true
    }
    if (!isWaiting) return false
    if (press.isRepeat) return true
    if (this.isFinding) this.find(press)
    else if (this.recording !== undefined) this.recordPress(this.recording.id, press)
    return true
  }

  /**
   * Show the modifiers still held after a key went up.
   * @param modifiers - those held.
   */
  hold(modifiers: KeyPress['modifiers']): void {
    if (this.recording === undefined || this.recording.clash !== undefined || this.recording.held.length === 0) return
    this.recording = { ...this.recording, held: this.modifierKeycaps(modifiers) }
    this.refresh()
  }

  private find(press: KeyPress): void {
    if (press.isModifier) return
    const described = this.describe(press)
    if (described === undefined) return
    this.isFinding = false
    this.query = described.keys.join('')
    this.found = new Set(described.conflicts)
    this.refresh()
  }

  private recordPress(id: ShortcutCommandId, press: KeyPress): void {
    if (press.isModifier) {
      this.recording = { id, held: this.modifierKeycaps(press.modifiers) }
      this.refresh()
      return
    }
    const isClearing = press.code === 'Backspace' && press.modifiers.length === 0
    if (isClearing) {
      this.assign(id, null)
      return
    }
    const refusal = this.refusalOf(press)
    if (refusal === undefined) {
      this.assign(id, { code: press.code, modifiers: press.modifiers })
      return
    }
    this.recording = { id, held: [], refusal }
    this.refresh()
  }

  /** Why no command may have a combination; undefined when one may. */
  private refusalOf(press: KeyPress): string | undefined {
    const { ports: { t, shortcuts: { platform } } } = this
    const described = this.describe(press)
    if (described === undefined) return t('refused.unsupported')
    const hasModifier = press.modifiers.some(modifier => modifier !== 'shift')
    if (!hasModifier || described.issue === 'modifier-required') {
      const usable = platform === 'macos' ? (['meta', 'control', 'alt'] as const) : (['control', 'alt'] as const)
      return t('refused.modifier', { modifiers: this.listed('disjunction', usable.flatMap(modifier => this.modifierKeycaps([modifier]))) })
    }
    const keys = described.keys.join('')
    const use = reservedUse(press, platform)
    if (use !== undefined) return t('refused.used', { keys, use: t(`use.${use}`) })
    const fixed = this.fixedOwner(described)
    if (fixed !== undefined) return fixed
    if (described.issue === null) return undefined
    const reasons = { 'reserved': 'refused.system', 'unsupported-browser': 'refused.browser', 'unsupported-key': 'refused.unsupported' } as const
    return t(reasons[described.issue], { keys })
  }

  /** Save a combination, or ask first when another command has it. */
  private assign(id: ShortcutCommandId, binding: Combination | null): void {
    const described = this.ports.shortcuts.describeBinding(binding)
    const owners = described.conflicts.filter(owner => owner !== id)
    if (binding === null || owners.length === 0) {
      void this.save({ id, binding }, [])
      return
    }
    const refusal = this.fixedOwner(described)
    this.recording = refusal === undefined
      ? { id, held: [], clash: { binding, keys: this.keycaps(described.keys), owners } }
      : { id, held: [], refusal }
    this.refresh()
  }

  /** Which fixed action a combination belongs to, in words; undefined for none. */
  private fixedOwner(described: ReturnType<Shortcuts['describeBinding']>): string | undefined {
    const { shortcuts, t } = this.ports
    const owner = shortcuts.fixedCatalog.getSnapshot().find(row => described.conflicts.includes(row.id))
    return owner === undefined ? undefined : t('refused.fixed', { keys: described.keys.join(''), name: owner.label })
  }

  private async save(change: FailedSave, from: readonly ShortcutCommandId[]): Promise<void> {
    const { shortcuts } = this.ports
    const { id, binding } = change
    this.recording = undefined
    this.failed = undefined
    this.hasResetFailed = false
    this.refresh()
    const isTaking = binding !== null && from.length > 0
    const { status } = await shortcuts.edit(
      isTaking ? { type: 'take', id, binding, from } : { type: 'set', id, binding }, shortcuts.config.getSnapshot().revision,
    )
    // An unreadable document is reported over the whole page.
    if (status === 'saved' || status === 'unreadable') return
    this.failed = change
    this.refresh()
  }

  private async resetAll(): Promise<void> {
    const { shortcuts } = this.ports
    const { status } = await shortcuts.edit({ type: 'reset-all' }, shortcuts.config.getSnapshot().revision)
    this.failed = undefined
    this.hasResetFailed = status !== 'saved' && status !== 'unreadable'
    this.refresh()
  }

  /** What the service says of a combination; undefined for a key no command can have. */
  private describe({ code, modifiers }: Combination): ReturnType<Shortcuts['describeBinding']> | undefined {
    try {
      return this.ports.shortcuts.describeBinding({ code, modifiers })
    } catch (_unsupportedCode) {
      // The service throws for a physical key it has no name for, and for nothing else.
      return undefined
    }
  }

  private keycaps(keys: readonly string[]): readonly string[] {
    return keycapsOf(keys, this.ports.shortcuts.platform)
  }

  /** The keycaps of held modifiers: those of any combination with them, without its key. */
  private modifierKeycaps(modifiers: KeyPress['modifiers']): readonly string[] {
    return this.keycaps(this.ports.shortcuts.describeBinding({ code: 'KeyA', modifiers }).keys).slice(0, -1)
  }

  private listed(type: 'conjunction' | 'disjunction', names: readonly string[]): string {
    return new Intl.ListFormat(this.ports.language(), { type }).format(names)
  }

  /** Whether the keyboard belongs to the page changes what the desktop does with its menu keys. */
  private updateCapture(): void {
    const isCapturing = this.isFinding || (this.recording !== undefined && this.recording.clash === undefined)
    if (isCapturing === this.isCapturing) return
    this.isCapturing = isCapturing
    this.ports.shortcuts.recording(isCapturing).catch((error: unknown) => {
      console.warn('shortcuts: the menu keys could not be set aside', error)
      const recording = this.recording
      if (!isCapturing || recording === undefined) return
      this.recording = { ...recording, refusal: this.ports.t('record.failed') }
      this.refresh()
    })
  }

  private refresh(): void {
    this.updateCapture()
    this.shown.set(this.draw())
  }

  private draw(): ShortcutsView {
    const { shortcuts, t } = this.ports
    const { status } = shortcuts.config.getSnapshot()
    const catalog = shortcuts.catalog.getSnapshot()
    const entries: readonly ListedShortcut[] = [...catalog, ...shortcuts.fixedCatalog.getSnapshot()]
    const typed = typedKeysOf(this.query)
    const listed = entries.filter(entry => this.isListed(entry, typed))
    const groups = GROUPS.map((id): ShortcutGroupView => {
      const rows = listed.filter(entry => (entry.place?.group ?? 'other') === id).sort(byPlace).map(entry => this.row(entry))
      return { id, label: t(`group.${id}`), rows, isModified: rows.some(row => row.isModified) }
    }).filter(group => group.rows.length > 0)
    const broken = this.broken()
    return {
      groups,
      query: this.query,
      example: {
        symbols: shortcuts.describeBinding({ code: 'KeyD', modifiers: ['primary', 'shift'] }).keys.join(''),
        words: shortcuts.platform === 'macos' ? 'cmd d' : 'ctrl d',
      },
      isFinding: this.isFinding,
      modifiedCount: catalog.filter(entry => entry.modified).length,
      isAskingReset: this.isAskingReset,
      hasResetFailed: this.hasResetFailed,
      isLocked: status !== 'ready',
      ...broken === undefined ? {} : { broken },
    }
  }

  private isListed(entry: ListedShortcut, typed: TypedKeys | undefined): boolean {
    if (this.found !== undefined) return this.found.has(entry.id)
    const query = this.query.trim().toLowerCase()
    const names = [entry.label, ...isEditable(entry) ? entry.aliases : []]
    if (names.some(name => name.toLowerCase().includes(query))) return true
    if (typed === undefined) return false
    const keycap = entry.keys.at(-1) ?? ''
    if (isEditable(entry)) return entry.binding !== null && matchesTyped(entry.binding, keycap, typed)
    // A gesture has keys held and no key of its own.
    if (entry.motion !== undefined) {
      const held = this.keycaps(entry.keys)
      return typed.key === '' && this.modifierKeycaps(typed.modifiers).every(key => held.includes(key))
    }
    return entry.bindings.some(binding => matchesTyped(binding, keycap, typed))
  }

  private row(entry: ListedShortcut): ShortcutRow {
    const { shortcuts } = this.ports
    const recording = this.recording?.id === entry.id ? this.recording : undefined
    const keys = this.keycaps(entry.keys)
    const base = { id: entry.id, label: entry.label, keys, isAskedFor: this.recording?.clash?.owners.includes(entry.id) === true }
    if (!isEditable(entry)) {
      return { ...base, isFixed: true, isModified: false, defaultKeys: keys, ...entry.motion === undefined ? {} : { motion: entry.motion } }
    }
    const note = this.note(entry.id, recording)
    const pressed = recording?.clash?.keys ?? recording?.held ?? []
    const shownKeys = pressed.length > 0 ? pressed : keys
    return {
      ...base,
      isFixed: false,
      isModified: entry.modified,
      defaultKeys: this.keycaps(shortcuts.describeBinding(shortcuts.defaultBinding(entry.id)).keys),
      ...note === undefined ? {} : { note },
      ...recording === undefined ? {} : {
        recording: { keys: shownKeys, isLive: pressed.length > 0, hasClash: recording.clash !== undefined },
      },
    }
  }

  private note(id: ShortcutCommandId, recording: Recording | undefined): RowNote | undefined {
    const { shortcuts, t } = this.ports
    if (recording === undefined && this.failed?.id === id) return { tone: 'bad', text: t('save.failed'), canRetry: true }
    if (recording === undefined) return undefined
    if (recording.refusal !== undefined) return { tone: 'bad', text: recording.refusal, canRetry: false }
    const { clash } = recording
    if (clash !== undefined) {
      const names = shortcuts.catalog.getSnapshot().filter(row => clash.owners.includes(row.id)).map(row => row.label)
      return { tone: 'warn', text: t('clash', { keys: clash.keys.join(''), names: this.listed('conjunction', names) }), canRetry: false }
    }
    const clear = shortcuts.describeBinding({ code: 'Backspace', modifiers: [] }).keys.join('')
    return { tone: 'hint', text: t('record.hint', { clear }), canRetry: false }
  }

  private broken(): ShortcutsView['broken'] {
    const { shortcuts, t } = this.ports
    const { status, error, usingDefaults } = shortcuts.config.getSnapshot()
    if (status !== 'unreadable') return undefined
    const using = t(usingDefaults ? 'broken.usingDefaults' : 'broken.usingLast')
    return { title: t('broken.title', { reason: t(`broken.${error ?? 'read'}`), using }), canOpenFile: shortcuts.openFile !== undefined }
  }
}
