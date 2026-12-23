/**
 * One open picker: what it shows, what is selected and what every command does. The dialog only draws {@link PickerState}
 * and calls these commands; another dialog over the same picker would show the same.
 * @module
 */
import type { HostId } from '@openatelier/hosts/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { PickFilter, PickOptions, PickResult } from '../../contract.ts'
import type { FoundItem, KnownPlaces, Places } from '../../types.ts'
import { placeItems, trashItems, type BatchResult, type BusyWith, type HeldItems, type Placing, type TakenAnswer } from './changes.ts'
import type { PickerOrder } from './entries.ts'
import { Folders, type Listing } from './folders.ts'
import type { ChangeFailure, HostFiles } from './host-files.ts'
import { lookAlong, type Found } from './lookup.ts'
import type { PickerLook, PickerMemory, PickerSize, PickerViewName } from './memory.ts'
import { foldName, freeName, problemOf, typedOn, type NameProblem, type TypedLetters } from './names.ts'
import { completedPath, folderAsTyped, folderOf, isPath, nameOf, shownPath } from './paths.ts'
import { columnsBefore, firstColumn, RowMaker, targetOf, type PickerColumn, type PickerRow, type PickTarget, type RowLook } from './rows.ts'
import { NOTHING, only, range, stepFrom, toggled, type PressGesture, type Selection } from './selection.ts'

/** Something the dialog says for a moment. */
export type PickerNotice =
  | { readonly type: 'done'; readonly what: 'created' | 'renamed' | 'trashed' | 'path-copied' | 'already-here'; readonly name: string }
  | { readonly type: 'counted'; readonly what: 'copied' | 'cut' | 'pasted' | 'duplicated'; readonly count: number }
  | { readonly type: 'name'; readonly problem: NameProblem }
  | { readonly type: 'failed'; readonly reason: ChangeFailure; readonly name: string }
  | { readonly type: 'refused'; readonly row: PickerRow }
  | { readonly type: 'path-not-found'; readonly path: string }
  | { readonly type: 'path-not-copied' }

/** The name being written: of a new item, or another one for an item. */
export type Naming =
  | { readonly type: 'new'; readonly isFolder: boolean; readonly name: string }
  | { readonly type: 'rename'; readonly path: string; readonly isFolder: boolean; readonly name: string }

/** The items with a tag, in place of a folder. */
export interface TagShown {
  readonly tag: string
  readonly status: 'loading' | 'done' | 'failed'
  readonly items: readonly FoundItem[]
  readonly isCut: boolean
}

/** What the commands set; the rest of {@link PickerState} follows from it. */
interface Core {
  readonly look: PickerLook
  readonly places: Places | undefined
  /** The folder shown; undefined until it is known where to begin. */
  readonly folder: string | undefined
  /** How many times a folder was gone to, the one shown already among them. */
  readonly arrivals: number
  readonly back: readonly string[]
  readonly forward: readonly string[]
  readonly selection: Selection
  readonly query: string
  readonly found: Found | undefined
  readonly tag: TagShown | undefined
  /** Which of the caller's types is chosen; undefined for all files. */
  readonly filter: PickFilter | undefined
  readonly expanded: ReadonlySet<string>
  readonly firstColumn: string | undefined
  readonly held: HeldItems | undefined
  readonly busy: BusyWith | undefined
  /** The name that is taken, while the user is asked about it. */
  readonly taken: string | undefined
  readonly naming: Naming | undefined
  readonly notice: PickerNotice | undefined
}

/** All a dialog draws. */
export interface PickerState extends Core {
  readonly recent: readonly string[]
  readonly listing: Listing
  readonly rows: readonly PickerRow[]
  /** Empty unless columns are shown. */
  readonly columns: readonly PickerColumn[]
  readonly target: PickTarget
}

/** Items cut or copied, for every picker of the window: they can be pasted after the dialog was closed. */
export interface HeldSlot {
  current: HeldItems | undefined
}

/** What a picker is made with. */
export interface PickerPorts {
  readonly hostId: HostId
  readonly files: HostFiles
  readonly memory: PickerMemory
  readonly held: HeldSlot
  /** Put words on the computer's clipboard. */
  readonly copyText: (text: string) => Promise<void>
  /** What a copy beside its original is called. */
  readonly copyWord: () => string
  /** The user confirmed, or cancelled. */
  readonly finish: (result: PickResult | undefined) => void
}

/** Where a picker goes on a key. */
export type KnownPlace = keyof KnownPlaces

/** A press of the arrow keys: how far, and whether the range is stretched. */
export interface FocusStep {
  readonly by: number
  readonly isStretching: boolean
}

const NO_ROWS: readonly PickerRow[] = []
const NOTHING_LISTED: Listing = { status: 'loading', entries: [] }

/** One open picker. */
export class Picker {
  /** What is drawn. */
  readonly state: ValueSource<PickerState>
  private readonly folders: Folders
  private readonly rowMaker: RowMaker
  private readonly lifetime = new AbortController()
  private searching = new AbortController()
  /** The folders picked last, as they were when it was opened. */
  private readonly recent: readonly string[]
  private typed: TypedLetters | undefined
  private answerTaken: ((answer: TakenAnswer) => void) | undefined
  private core: Core
  /** A folder that was gone into before it was listed; its first item is selected once it is. */
  private selectsFirstIn: string | undefined

  /**
   * @param options - what is asked for.
   * @param ports - what it is made with.
   */
  constructor(readonly options: PickOptions, private readonly ports: PickerPorts) {
    this.folders = new Folders(ports.files, () => { this.listed() })
    this.rowMaker = new RowMaker(this.folders)
    this.recent = ports.memory.recent(ports.hostId)
    this.core = {
      look: ports.memory.look(), places: undefined, folder: undefined, arrivals: 0, back: [], forward: [], selection: NOTHING, query: '',
      found: undefined, tag: undefined, filter: options.filters?.[0], expanded: new Set(), firstColumn: undefined,
      held: ports.held.current, busy: undefined, taken: undefined, naming: undefined, notice: undefined,
    }
    this.state = new ValueSource(this.drawn())
    void this.begin()
  }

  /** End everything that is under way. */
  dispose(): void {
    this.lifetime.abort()
    this.searching.abort()
    this.folders.dispose()
    this.answerTaken?.('stop')
  }

  // Going places.

  /**
   * Show a folder.
   * @param folder - its path.
   * @param select - an item in it to select.
   */
  enter(folder: string, select?: string): void {
    const { folder: before, back, arrivals } = this.core
    if (folder === before) {
      const selected = select === undefined ? {} : { selection: only(select) }
      this.set({ arrivals: arrivals + 1, tag: undefined, query: '', found: undefined, ...selected })
      return
    }
    this.show(folder, { back: before === undefined ? back : [...back, before], forward: [] }, select)
  }

  /** Show the folder above, with the one that was shown selected. */
  readonly goUp = (): void => {
    const { folder } = this.core
    const above = folder === undefined ? undefined : folderOf(folder)
    if (above !== undefined) this.enter(above, folder)
  }

  /** Show what was shown before. */
  readonly goBack = (): void => {
    const { back, forward, folder } = this.core
    const last = back.at(-1)
    if (last !== undefined) this.show(last, { back: back.slice(0, -1), forward: folder === undefined ? forward : [folder, ...forward] })
  }

  /** Show what {@link goBack} came from. */
  readonly goForward = (): void => {
    const { back, forward, folder } = this.core
    const [next, ...rest] = forward
    if (next !== undefined) this.show(next, { back: folder === undefined ? back : [...back, folder], forward: rest })
  }

  /** @param place - one of the usual folders; nothing happens where the computer has none. */
  goTo(place: KnownPlace): void {
    const folder = this.core.places?.known[place]
    if (folder !== undefined) this.enter(folder)
  }

  /** List the folder again. */
  readonly reload = (): void => {
    if (this.core.folder === undefined) void this.begin()
    else void this.folders.refresh(this.core.folder)
  }

  /**
   * Show the items with a tag.
   * @param tag - its name.
   */
  async showTag(tag: string): Promise<void> {
    const shown: TagShown = { tag, status: 'loading', items: [], isCut: false }
    this.set({ tag: shown, query: '', found: undefined })
    const answer = await this.ports.files.tagged(tag).then(
      ({ items, isCut }): TagShown => ({ tag, status: 'done', items, isCut }),
      (error: unknown): TagShown => {
        console.warn('file picker: the items with a tag are not known', tag, error)
        return { ...shown, status: 'failed' }
      },
    )
    if (this.core.tag === shown) this.set({ tag: answer })
  }

  /** Back from the items with a tag to the folder. */
  leaveTag(): void {
    this.set({ tag: undefined })
  }

  // Selecting.

  /**
   * Press an item.
   * @param row - the item.
   * @param gesture - what the press does; only the plain one where one item is picked.
   */
  press(row: PickerRow, gesture: PressGesture): void {
    if (row.refusal !== undefined) {
      this.say({ type: 'refused', row })
      return
    }
    this.set({ selection: this.pressed(row.entry.path, this.options.mode === 'files' ? gesture : 'only') })
  }

  /**
   * Move the selection with the arrow keys.
   * @param step - how far.
   */
  moveFocus({ by, isStretching }: FocusStep): void {
    const { selection } = this.core
    const path = stepFrom(selection, by, this.selectable())
    if (path === undefined) return
    const isRange = isStretching && this.options.mode === 'files'
    this.set({ selection: isRange ? this.pressed(path, 'range') : only(path) })
  }

  /** Select nothing. */
  clearSelection(): void {
    this.set({ selection: NOTHING })
  }

  /**
   * Go to the first item that begins with the letters typed.
   * @param letter - the letter typed now.
   * @param at - when, in milliseconds.
   */
  typeLetter(letter: string, at: number): void {
    this.typed = typedOn(this.typed, letter, at)
    const wanted = foldName(this.typed.letters)
    const found = this.selectable().find(path => foldName(nameOf(path)).startsWith(wanted))
    if (found !== undefined) this.set({ selection: only(found) })
  }

  /**
   * Go into a folder, or pick a file.
   * @param row - the item; the one with the focus without it.
   */
  open(row = this.focused()): void {
    if (row === undefined) return
    const { entry, refusal, isClosed } = row
    const isClosedFolder = isClosed && entry.kind === 'folder'
    if (refusal !== undefined || isClosedFolder) {
      this.say({ type: 'refused', row })
      return
    }
    if (entry.kind === 'folder') {
      this.enter(entry.path)
      return
    }
    if (!this.core.selection.paths.has(entry.path)) this.set({ selection: only(entry.path) })
    this.confirm()
  }

  /**
   * Open or close a folder in the list.
   * @param path - the folder.
   * @param isOpen - which of the two; closing it closes those in it.
   */
  setOpen(path: string, isOpen: boolean): void {
    const others = [...this.core.expanded].filter(each => each !== path && (isOpen || !each.startsWith(`${path}/`)))
    this.set({ expanded: new Set(isOpen ? [...others, path] : others) })
  }

  /** The right arrow: open the folder in the list, or go into its column. */
  goRight(): void {
    const row = this.focused()
    if (row?.entry.kind !== 'folder' || row.isClosed) return
    const { path } = row.entry
    if (this.core.look.view !== 'columns') {
      this.setOpen(path, true)
      return
    }
    this.selectsFirstIn = path
    this.enter(path)
    this.selectFirst()
  }

  /** The left arrow: close the folder in the list or go to the one it is in, or go to the column before. */
  goLeft(): void {
    if (this.core.look.view === 'columns') {
      this.goUp()
      return
    }
    const row = this.focused()
    if (row === undefined) return
    const { path } = row.entry
    const container = folderOf(path)
    if (this.core.expanded.has(path)) this.setOpen(path, false)
    else if (row.depth > 0 && container !== undefined) this.set({ selection: only(container) })
  }

  // How it looks.

  /** @param view - how folders are shown. */
  setView(view: PickerViewName): void {
    this.setLook({ view })
  }

  /** @param order - what items are ordered by. */
  setOrder(order: PickerOrder): void {
    this.setLook({ order })
  }

  /** Show hidden items, or leave them out. */
  readonly toggleHidden = (): void => {
    this.setLook({ isShowingHidden: !this.core.look.isShowingHidden })
  }

  /** @param size - the dialog's size; undefined for the one it comes with. */
  setSize(size: PickerSize | undefined): void {
    const { size: _before, ...look } = this.core.look
    this.keepLook(size === undefined ? look : { ...look, size })
  }

  /** @param filter - one of the caller's types; undefined for all files. */
  setFilter(filter: PickFilter | undefined): void {
    this.set({ filter })
  }

  // Searching.

  /**
   * Search, or say where to go: the folder shown is searched at once, and {@link lookFurther} finds the rest.
   * @param query - what is in the field.
   */
  setQuery(query: string): void {
    this.set({ query, ...query.trim() === '' ? { found: undefined } : {} })
  }

  /** Look for what is typed beyond the folder shown. */
  async lookFurther(): Promise<void> {
    this.searching.abort()
    const { query } = this.core
    if (query.trim() === '') return
    this.searching = new AbortController()
    const { signal } = this.searching
    if (isPath(query.trim())) {
      const home = this.core.places?.known.home
      if (home === undefined) return
      this.set({ found: { type: 'path', typed: query, path: undefined } })
      const path = await lookAlong(query, home, this.ports.files, signal)
      if (!signal.aborted) this.set({ found: { type: 'path', typed: query, path } })
      return
    }
    this.set({ found: { type: 'names', typed: query, suggestions: undefined } })
    const suggestions = await this.ports.files.suggest(query.trim()).catch((error: unknown) => {
      console.warn('file picker: folders elsewhere could not be looked for', error)
      return []
    })
    if (!signal.aborted) this.set({ found: { type: 'names', typed: query, suggestions } })
  }

  /** Go on with the typed path as far as only one way leads. */
  async completePath(): Promise<void> {
    const { query } = this.core
    const known = this.core.found
    if (known?.type !== 'path' || known.typed !== query || known.path === undefined) await this.lookFurther()
    const { found } = this.core
    if (found?.type !== 'path' || found.typed !== query || found.path === undefined) return
    this.setQuery(completedPath(query, found.path.folders.map(folder => folder.name)))
    await this.lookFurther()
  }

  /**
   * Go where a typed path leads: into a folder, or to a file in its own.
   * @param typed - the path.
   * @returns whether anything is there.
   */
  async goToPath(typed: string): Promise<boolean> {
    const home = this.core.places?.known.home ?? '/'
    const { target, leadsTo } = await lookAlong(typed, home, this.ports.files, this.lifetime.signal)
    if (leadsTo === 'nothing') {
      this.say({ type: 'path-not-found', path: typed })
      return false
    }
    const folder = folderOf(target)
    if (leadsTo === 'file' && folder !== undefined) this.enter(folder, target)
    else this.enter(target)
    return true
  }

  /** Put the path of the folder shown into the search field, to go on from. */
  startPath(): void {
    const { folder, places } = this.core
    if (folder === undefined) return
    this.setQuery(folderAsTyped(shownPath(folder, places?.known.home)))
  }

  // Changing files.

  /**
   * Begin to name a new item.
   * @param isFolder - a folder, or an empty file.
   * @param name - the name offered, with a number when it is taken.
   */
  startNew(isFolder: boolean, name: string): void {
    const { folder, busy } = this.core
    if (folder === undefined || busy !== undefined || this.folders.of(folder).status === 'failed') return
    const others = this.folders.of(folder).entries.map(entry => entry.name)
    this.startNaming({ type: 'new', isFolder, name: freeName(name, isFolder, others) })
  }

  /** @param path - the item to give another name; the selected one without it. */
  startRename(path = this.onlySelected()): void {
    const row = this.state.getSnapshot().rows.find(({ entry }) => entry.path === path)
    if (row === undefined || this.core.busy !== undefined) return
    const { entry } = row
    this.startNaming({ type: 'rename', path: entry.path, isFolder: entry.kind === 'folder', name: entry.name })
  }

  /** Leave the name as it was, or the new item unmade. */
  cancelNaming(): void {
    this.set({ naming: undefined })
  }

  /**
   * Take the name that was written.
   * @param written - the name.
   */
  async finishNaming(written: string): Promise<void> {
    const { naming, folder: shown } = this.core
    if (naming === undefined || shown === undefined) return
    this.set({ naming: undefined })
    const name = written.trim()
    const isRename = naming.type === 'rename'
    if (isRename && (name === '' || name === naming.name)) return
    const folder = isRename ? folderOf(naming.path) ?? shown : shown
    const others = this.folders.of(folder).entries.map(entry => entry.name).filter(other => !isRename || other !== naming.name)
    const problem = problemOf(name, others)
    if (problem !== undefined) {
      this.say({ type: 'name', problem })
      return
    }
    const outcome = isRename
      ? await this.ports.files.place({ mode: 'move', source: naming.path, folder, name, onTaken: { type: 'fail' } }, this.lifetime.signal)
      : await this.ports.files.create(folder, name, naming.isFolder)
    if (this.lifetime.signal.aborted) return
    if (!outcome.ok) {
      this.say(outcome.reason === 'taken' ? { type: 'name', problem: 'taken' } : { type: 'failed', reason: outcome.reason, name })
      return
    }
    await this.showChanged([folder], [outcome.path])
    this.say({ type: 'done', what: isRename ? 'renamed' : 'created', name })
  }

  /**
   * Hold items to be pasted.
   * @param mode - copied, or cut.
   * @param paths - the items; the selected ones without them.
   */
  hold(mode: HeldItems['mode'], paths = this.selected()): void {
    if (paths.length === 0) return
    this.keepHeld({ mode, paths })
    this.say({ type: 'counted', what: mode === 'cut' ? 'cut' : 'copied', count: paths.length })
  }

  /** @returns whether there is anything to paste, and a folder to paste it into. */
  canPaste(): boolean {
    const { folder, held } = this.core
    return held !== undefined && folder !== undefined && this.folders.of(folder).failure === undefined
  }

  /**
   * Paste what is held into the folder shown.
   * @param isMoving - move even what was copied.
   */
  async paste(isMoving: boolean): Promise<void> {
    const { held, folder } = this.core
    if (held === undefined || folder === undefined || !this.canPaste()) return
    const mode = isMoving || held.mode === 'cut' ? 'move' : 'copy'
    const result = await this.place(mode, held.paths.map(source => ({ source, folder })))
    if (result === undefined) return
    if (mode === 'move' && result.done.length > 0) this.keepHeld(undefined)
    const isInPlace = held.paths.every(path => folderOf(path) === folder)
    if (result.done.length > 0) this.say({ type: 'counted', what: 'pasted', count: result.done.length })
    else if (mode === 'move' && isInPlace) this.say({ type: 'done', what: 'already-here', name: '' })
  }

  /** @param paths - items to copy beside themselves; the selected ones without them. */
  async duplicate(paths = this.selected()): Promise<void> {
    const items = paths.flatMap((source): Placing[] => {
      const folder = folderOf(source)
      return folder === undefined ? [] : [{ source, folder }]
    })
    const result = await this.place('copy', items)
    if (result !== undefined && result.done.length > 0) this.say({ type: 'counted', what: 'duplicated', count: result.done.length })
  }

  /** @param answer - what to do about the taken name. */
  answer(answer: TakenAnswer): void {
    this.answerTaken?.(answer)
  }

  /** @param paths - items to move to the trash; the selected ones without them. */
  async trash(paths = this.selected()): Promise<void> {
    if (paths.length === 0 || this.core.busy !== undefined) return
    this.set({ busy: 'trashing' })
    const result = await trashItems(paths, this.ports.files)
    await this.settle(result, [])
    const [first] = result.done
    if (first !== undefined && result.failure === undefined) this.say({ type: 'done', what: 'trashed', name: nameOf(first) })
  }

  /** @param path - the item whose path goes on the clipboard; the selected one without it. */
  async copyPath(path = this.onlySelected()): Promise<void> {
    if (path === undefined) return
    const isCopied = await this.ports.copyText(path).then(() => true, (error: unknown) => {
      console.warn('file picker: the clipboard took nothing', error)
      return false
    })
    this.say(isCopied ? { type: 'done', what: 'path-copied', name: nameOf(path) } : { type: 'path-not-copied' })
  }

  /** @param path - an item to show in the computer's file manager. */
  async reveal(path: string): Promise<void> {
    const outcome = await this.ports.files.reveal(path)
    if (!outcome.ok) this.say({ type: 'failed', reason: outcome.reason, name: nameOf(path) })
  }

  // The end.

  /** Answer with what is picked; nothing happens while something stands in the way. */
  readonly confirm = (): void => {
    const { target } = this.state.getSnapshot()
    const { folder } = this.core
    const [first] = target.paths
    if (target.blocker !== undefined || folder === undefined || first === undefined) return
    const { memory, hostId, finish, files } = this.ports
    const isFolder = this.options.mode === 'directory'
    if (this.options.rememberKey !== undefined) memory.keepLastFolder(hostId, this.options.rememberKey, folder)
    memory.keepRecent(hostId, isFolder ? first : folder)
    finish({ hostId, paths: target.paths, files: isFolder ? [] : target.paths.map(path => files.picked(path)) })
  }

  /** Answer with nothing. */
  readonly cancel = (): void => {
    this.ports.finish(undefined)
  }

  /** Take back what is said. @param notice - only while it is still this. */
  dropNotice(notice: PickerNotice): void {
    if (this.core.notice === notice) this.set({ notice: undefined })
  }

  // Inside.

  private async begin(): Promise<void> {
    const { memory, hostId, files } = this.ports
    const { rememberKey, startPath } = this.options
    const remembered = rememberKey === undefined ? undefined : memory.lastFolder(hostId, rememberKey)
    const first = remembered ?? startPath
    if (first !== undefined) this.show(first, { back: [], forward: [] })
    const places = await files.places().catch((error: unknown) => {
      console.warn('file picker: the places beside the listing are not known', error)
      return undefined
    })
    if (this.lifetime.signal.aborted) return
    this.set({ places })
    const { folder } = this.core
    const isGone = folder !== undefined && folder === first && this.folders.of(folder).failure === 'not-found'
    if (folder === undefined || isGone) this.show(places?.known.home ?? '/', { back: [], forward: [] })
  }

  private show(folder: string, way: Pick<Core, 'back' | 'forward'>, select?: string): void {
    this.typed = undefined
    this.searching.abort()
    this.set({
      ...way, folder, arrivals: this.core.arrivals + 1, selection: select === undefined ? NOTHING : only(select),
      query: '', found: undefined, tag: undefined,
      expanded: new Set(), naming: undefined, notice: undefined, firstColumn: firstColumn(this.core.firstColumn, folder),
    })
  }

  private set(change: Partial<Core>): void {
    if (this.lifetime.signal.aborted) return
    this.core = { ...this.core, ...change }
    // Letting a folder go or reading one may tell of a change by itself; what is drawn is reckoned after it.
    this.folders.want(this.wanted())
    this.state.set(this.drawn())
  }

  private say(notice: PickerNotice): void {
    this.set({ notice })
  }

  private setLook(change: Partial<PickerLook>): void {
    this.keepLook({ ...this.core.look, ...change })
  }

  private keepLook(look: PickerLook): void {
    this.ports.memory.keepLook(look)
    this.set({ look })
  }

  private keepHeld(held: HeldItems | undefined): void {
    this.ports.held.current = held
    this.set({ held })
  }

  private startNaming(naming: Naming): void {
    // A column has no room for a field.
    if (this.core.look.view === 'columns') this.setLook({ view: 'list' })
    this.set({ naming, query: '', found: undefined, tag: undefined })
  }

  private rowLook(): RowLook {
    const { look, filter } = this.core
    return {
      order: look.order, isShowingHidden: look.isShowingHidden,
      rules: { mode: this.options.mode, filter }, disabled: this.options.disabled ?? [],
    }
  }

  private wanted(): ReadonlySet<string> {
    const { folder, look, expanded, firstColumn: first } = this.core
    if (folder === undefined) return new Set()
    if (look.view === 'list') return new Set([folder, ...expanded])
    if (look.view === 'icons' || first === undefined) return new Set([folder])
    const chosen = this.chosenFolder(this.rowMaker.of(folder, this.rowLook()))
    return new Set([...columnsBefore(first, folder), folder, ...chosen === undefined ? [] : [chosen]])
  }

  /** The folder the last column shows: the only item selected, when it can be gone into. */
  private chosenFolder(rows: readonly PickerRow[]): string | undefined {
    const { paths } = this.core.selection
    const row = paths.size === 1 ? rows.find(({ entry }) => paths.has(entry.path)) : undefined
    return row?.entry.kind === 'folder' && !row.isClosed ? row.entry.path : undefined
  }

  private drawn(): PickerState {
    const { core, folders, rowMaker } = this
    const { folder, look, expanded, query, selection } = core
    const { recent } = this
    const rowLook = this.rowLook()
    if (folder === undefined) {
      const target = targetOf(undefined, NO_ROWS, selection, rowLook, folders)
      return { ...core, recent, listing: NOTHING_LISTED, rows: NO_ROWS, columns: [], target }
    }
    const searched = isPath(query.trim()) ? '' : query.trim()
    const isInList = look.view === 'list' && searched === ''
    const rows = isInList ? rowMaker.withOpenFolders(folder, rowLook, expanded) : rowMaker.of(folder, rowLook, searched)
    const listing = folders.of(folder)
    // What a search leaves out stays selected, and is picked all the same.
    const pickable = searched === '' ? rows : rowMaker.of(folder, rowLook)
    return {
      ...core, recent, listing, rows, columns: look.view === 'columns' ? this.columns(folder, rows, rowLook) : [],
      target: targetOf(listing.status === 'loading' ? undefined : folder, pickable, selection, rowLook, folders),
    }
  }

  private columns(folder: string, rows: readonly PickerRow[], look: RowLook): readonly PickerColumn[] {
    const { folders, rowMaker } = this
    const before = columnsBefore(this.core.firstColumn ?? folder, folder)
    const way = [...before.slice(1), folder]
    const chosen = this.chosenFolder(rows)
    return [
      ...before.map((each, index) => ({
        folder: each, listing: folders.of(each), rows: rowMaker.of(each, look), leadsTo: way[index] ?? folder,
      })),
      { folder, listing: folders.of(folder), rows },
      ...chosen === undefined ? [] : [{ folder: chosen, listing: folders.of(chosen), rows: rowMaker.of(chosen, look) }],
    ]
  }

  private listed(): void {
    if (this.lifetime.signal.aborted) return
    this.set({})
    this.selectFirst()
  }

  private selectFirst(): void {
    const { folder, selection } = this.core
    if (folder === undefined || folder !== this.selectsFirstIn || this.folders.of(folder).status === 'loading') return
    this.selectsFirstIn = undefined
    const [first] = this.selectable()
    if (selection.paths.size === 0 && first !== undefined) this.set({ selection: only(first) })
  }

  private selectable(): readonly string[] {
    return this.state.getSnapshot().rows.filter(row => row.refusal === undefined).map(row => row.entry.path)
  }

  private pressed(path: string, gesture: PressGesture): Selection {
    const { selection } = this.core
    if (gesture === 'only') return only(path)
    if (gesture === 'toggle') return toggled(selection, path)
    const { rows } = this.state.getSnapshot()
    const files = rows.filter(row => row.refusal === undefined && row.entry.kind !== 'folder').map(row => row.entry.path)
    const order = files.includes(path) ? files : this.selectable()
    return range(selection.anchor ?? path, path, order)
  }

  private focused(): PickerRow | undefined {
    const { focus } = this.core.selection
    return this.state.getSnapshot().rows.find(({ entry }) => entry.path === focus)
  }

  private selected(): readonly string[] {
    const { rows } = this.state.getSnapshot()
    return rows.filter(({ entry }) => this.core.selection.paths.has(entry.path)).map(({ entry }) => entry.path)
  }

  private onlySelected(): string | undefined {
    const selected = this.selected()
    return selected.length === 1 ? selected[0] : undefined
  }

  /** Move or copy, one batch at a time. */
  private async place(mode: 'move' | 'copy', items: readonly Placing[]): Promise<BatchResult | undefined> {
    if (items.length === 0 || this.core.busy !== undefined) return undefined
    const busy = mode === 'move' ? 'moving' : 'copying'
    this.set({ busy })
    const result = await placeItems(mode, items, {
      files: this.ports.files, copyWord: this.ports.copyWord(), signal: this.lifetime.signal,
      askTaken: async (name) => {
        this.set({ taken: name })
        const answer = await new Promise<TakenAnswer>((resolve) => { this.answerTaken = resolve })
        this.answerTaken = undefined
        this.set({ taken: undefined })
        return answer
      },
    })
    await this.settle(result, result.done)
    return result
  }

  private async settle(result: BatchResult, select: readonly string[]): Promise<void> {
    this.set({ busy: undefined })
    await this.showChanged([...result.touched], select)
    if (result.failure !== undefined) this.say({ type: 'failed', ...result.failure })
  }

  /** List what changed again, and then select what is new; what is gone is selected no more. */
  private async showChanged(folders: readonly string[], select: readonly string[]): Promise<void> {
    await Promise.all(folders.map(folder => this.folders.refresh(folder)))
    const there = new Set(this.selectable())
    const wanted = select.length === 0 ? this.core.selection.paths : new Set(select)
    const paths = [...wanted].filter(path => there.has(path))
    const last = paths.at(-1)
    if (last === undefined) {
      if (select.length === 0) this.clearSelection()
      return
    }
    this.set({ selection: { ...only(last), paths: new Set(this.options.mode === 'files' ? paths : [last]) } })
  }
}
