/**
 * Changing files from a tree tab (目录树规格 3.5 to 3.7): naming new and old entries in place, cutting, copying and
 * pasting, duplicating, the trash, and taking all of it back. One thing at a time; what it asks, how far it is and what it
 * came to is the tab's {@link EditingView}.
 * @module
 */
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { relativeDirectoryUnder, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { PICTURE_AT_MOST_BYTES } from '../picture-size.ts'
import type { TreePlace } from '../types.ts'
import { Carrying, type Clash, type TakenAnswer, type TakenDecision, type TakenName } from './carrying.ts'
import type { FilesClipboard, HeldFiles, TreeItem } from './clipboard.ts'
import type { ChangeFailure, Disk } from './disk.ts'
import type { Dragged } from './dragging.ts'
import { History, type Change } from './history.ts'
import type { IncomingFiles } from './host-files.ts'
import type { FilesLocaleKey } from './locales.ts'
import type { FilesTranslate } from './menu.ts'
import { checkNewName, checkOtherName, type NameVerdict } from './names.ts'
import { folderPathOf, pathIn, spelledApart } from './paths.ts'

/** An entry being named in the tree. */
export type Naming =
  | { readonly type: 'create'; readonly folder: string; readonly isFolder: boolean }
  | { readonly type: 'rename'; readonly item: TreeItem }

/** A question over the tree, which waits for its answer. */
export interface TakenQuestion {
  readonly name: string
  /** What the folder it goes into is called. */
  readonly folder: string
  /** What meets; two folders can be brought together. */
  readonly clash: Clash
  /** Whether more items may meet the same, so that one answer can do for them. */
  readonly hasMore: boolean
  readonly answer: (answer: TakenAnswer, isForAll: boolean) => void
}

/** Something that takes a while. */
export interface Job {
  readonly mode: 'move' | 'copy'
  readonly name: string
  readonly done: number
  readonly total: number
  readonly stop: () => void
}

/** An item something could not be done to. */
export interface FailedItem {
  readonly name: string
  readonly reason: string
}

/** What the last command came to. */
export interface EditingNotice {
  readonly text: string
  readonly isBad: boolean
  /** What failed, one by one; a notice with any stays until it is put away. */
  readonly failures: readonly FailedItem[]
  /** Whether it can be taken back from the notice. */
  readonly canUndo: boolean
}

/** What a tab shows of its changes. */
export interface EditingView {
  readonly naming: Naming | undefined
  /** Present once it has taken long enough to be worth telling. */
  readonly job: Job | undefined
  readonly question: TakenQuestion | undefined
  readonly notice: EditingNotice | undefined
}

/** What the changes ask of the tab and the application. */
export interface EditingPorts {
  /** The tree's directory; undefined while none is chosen. */
  readonly directory: () => string | undefined
  readonly controls: () => FileBrowserControls | undefined
  readonly disk: Disk
  readonly clipboard: FilesClipboard
  /** Open a file that was just made. */
  readonly openFile: (path: string) => void
  /** Things changed on disk, for what is kept by path. */
  readonly onChanged: (changes: readonly Change[]) => void
  readonly t: FilesTranslate
}

const NOTHING: EditingView = { naming: undefined, job: undefined, question: undefined, notice: undefined }
/** A job is told of once it takes longer. */
const JOB_SHOWN_AFTER_MS = 300
/** How long a notice stays. */
const NOTICE_MS = 5000

/** Items on their way into a folder. */
interface Bringing {
  readonly mode: 'move' | 'copy'
  /** The absolute path of the directory of the tree they come from; undefined for another program's files. */
  readonly root: string | undefined
  readonly items: readonly TreeItem[]
  /** The absolute path of the folder they go into; each stays in its own when undefined, as a duplicate. */
  readonly into: string | undefined
}

/** The time as a screenshot's name has it: `2026-12-21 14.40.12`. */
function timeInName(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-')
  return `${day} ${[two(now.getHours()), two(now.getMinutes()), two(now.getSeconds())].join('.')}`
}

function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    // A data URL: what is before the comma names the type.
    reader.onload = () => { resolve(typeof reader.result === 'string' ? reader.result.split(',')[1] ?? '' : '') }
    reader.onerror = () => { reject(reader.error ?? /* plain-error: The command's own failure is what the user is told. */ new Error('files: the picture could not be read')) }
    reader.readAsDataURL(file)
  })
}

/** Where a change left its item, or took it from when that went to the trash. */
function placeAfter(change: Change): TreePlace {
  return change.type === 'moved' ? change.to : change.at
}

/** The changes of one tree tab. */
export class TreeEditing {
  private readonly source = new ValueSource<EditingView>(NOTHING)
  /** What the tab shows of its changes. */
  readonly view: HostObservable<EditingView> = this.source
  readonly history = new History()
  private isBusy = false
  private noticeTimer: ReturnType<typeof setTimeout> | undefined
  private readonly closing = new AbortController()

  /** @param ports - what the changes ask of the tab and the application. */
  constructor(private readonly ports: EditingPorts) {}

  /** The tab is gone: what is running stops, and nothing is told any more. */
  dispose(): void {
    this.closing.abort()
    this.source.getSnapshot().question?.answer('stop', false)
    clearTimeout(this.noticeTimer)
  }

  /**
   * Begin a new file or folder: a field at the top of the folder.
   * @param isFolder - which of them.
   * @param folder - the absolute path of the folder it goes into.
   */
  startCreating(isFolder: boolean, folder: string): void {
    this.showTree()
    this.ports.controls()?.openDirectory(folder)
    this.update({ naming: { type: 'create', folder, isFolder }, notice: undefined })
  }

  /**
   * Begin giving an entry another name, in its own row.
   * @param item - the entry.
   */
  startRenaming(item: TreeItem): void {
    this.update({ naming: { type: 'rename', item }, notice: undefined })
  }

  /**
   * Check what is typed.
   * @param naming - what is being named.
   * @param text - what is typed.
   * @returns what to say of it; undefined when there is nothing.
   */
  check(naming: Naming, text: string): NameVerdict | undefined {
    const controls = this.ports.controls()
    if (naming.type === 'create') return checkNewName(text, controls?.listedIn(naming.folder) ?? [])
    return checkOtherName(text, naming.item.name, controls?.listedIn(folderPathOf(naming.item.path)) ?? [])
  }

  /**
   * Take a name, or drop the naming.
   * @param naming - what is being named; one that has ended already is ignored.
   * @param text - the name; undefined to change nothing.
   * @param isFromKeyboard - whether the keyboard goes back to the tree.
   */
  async finishNaming(naming: Naming, text: string | undefined, isFromKeyboard: boolean): Promise<void> {
    if (this.source.getSnapshot().naming !== naming) return
    this.update({ naming: undefined })
    const isUnchanged = naming.type === 'rename' && text === naming.item.name
    const isUsable = text !== undefined && !isUnchanged && this.check(naming, text)?.level !== 'error'
    if (!isUsable) {
      if (isFromKeyboard && naming.type === 'rename') this.ports.controls()?.select([naming.item.path], true)
      return
    }
    await this.alone(() => naming.type === 'create' ? this.create(naming, text, isFromKeyboard) : this.rename(naming.item, text, isFromKeyboard))
  }

  /**
   * Hold entries to be pasted, here or in another tree.
   * @param mode - whether pasting moves them.
   * @param items - the entries.
   */
  hold(mode: HeldFiles['mode'], items: readonly TreeItem[]): void {
    const root = this.ports.directory()
    if (root === undefined || items.length === 0) return
    const held: HeldFiles = { mode, root, items }
    this.ports.clipboard.hold(held)
    void this.ports.disk.offer(items.map(item => this.placeOf(item.path))).then((isOffered) => {
      if (isOffered) this.ports.clipboard.isOffered(held)
    })
    this.tell(this.ports.t(mode === 'cut' ? 'did.cut' : 'did.copy', { what: this.nameOf(items) }))
  }

  /**
   * Paste what is held in this window into a folder.
   * @param into - the folder's absolute path.
   * @param isMoving - move copied entries too.
   */
  async paste(into: string, isMoving = false): Promise<void> {
    await this.pasteHeld(this.ports.clipboard.held.getSnapshot(), into, isMoving)
  }

  /**
   * Paste what came from the computer's clipboard into a folder: this window's own files as they were cut or copied,
   * another program's as copies, and a picture alone as a new file.
   * @param incoming - what came.
   * @param into - the folder's absolute path.
   * @param isMoving - move copied entries too.
   */
  async pasteIncoming(incoming: IncomingFiles, into: string, isMoving = false): Promise<void> {
    const { items, picture, hasUnplaced, isTold } = incoming
    const { clipboard, t } = this.ports
    if (items.length > 0) await this.pasteHeld(clipboard.broughtBy(items), into, isMoving)
    else if (picture !== undefined) await this.alone(() => this.pastePicture(picture, into))
    else if (hasUnplaced) this.tell(t('drop.noPath'))
    else await this.pasteHeld(clipboard.leftWithout(isTold), into, isMoving)
  }

  private async pasteHeld(held: HeldFiles | undefined, into: string, isMoving: boolean): Promise<void> {
    if (held === undefined) {
      this.tell(this.ports.t('menu.nothingHeld'))
      return
    }
    const { root, items } = held
    const mode = isMoving || held.mode === 'cut' ? 'move' : 'copy'
    await this.alone(async () => {
      const hasMoved = await this.bring({ mode, root, items, into })
      if (mode === 'move' && hasMoved) this.ports.clipboard.release(held)
    })
  }

  /** A screenshot becomes a file named by the time, and is named by the user at once. */
  private async pastePicture(picture: File, into: string): Promise<void> {
    const { disk, t } = this.ports
    if (picture.size > PICTURE_AT_MOST_BYTES) {
      this.tell(t('picture.tooLarge'), { isBad: true })
      return
    }
    const name = `${t('picture.name', { time: timeInName(new Date()) })}.png`
    const outcome = await disk.writePicture({ folder: this.placeOf(into), name, data: await base64Of(picture) })
    if (!outcome.ok) {
      this.settle(undefined, [], this.failureOf(name, outcome))
      return
    }
    const path = this.pathOf(outcome.value.at)
    const written = workspaceTitleOf(path)
    this.settle(t('did.create', { name: written }), outcome.value.changes, [])
    this.ports.controls()?.openDirectory(into)
    this.ports.controls()?.select([path], false)
    this.startRenaming({ path, name: written, isFolder: false })
  }

  /**
   * Bring what was dragged into a folder.
   * @param dragged - what was dragged.
   * @param into - the folder's absolute path.
   * @param mode - whether it is moved.
   */
  async drop(dragged: Dragged, into: string, mode: 'move' | 'copy'): Promise<void> {
    await this.alone(async () => { await this.bring({ mode, root: dragged.root, items: dragged.items, into }) })
  }

  /**
   * Copy entries beside themselves.
   * @param items - the entries.
   */
  async duplicate(items: readonly TreeItem[]): Promise<void> {
    const root = this.ports.directory()
    if (root === undefined || items.length === 0) return
    await this.alone(async () => { await this.bring({ mode: 'copy', root, items, into: undefined }) })
  }

  /**
   * Move entries to the trash, and go on to the row after theirs.
   * @param items - the entries.
   */
  async trash(items: readonly TreeItem[]): Promise<void> {
    if (items.length === 0) return
    await this.alone(async () => {
      const after = this.ports.controls()?.entryAfter(items.map(item => item.path))
      const outcomes = await this.ports.disk.trash(items.map(item => this.placeOf(item.path)))
      const gone = items.filter((_, index) => outcomes[index]?.ok === true)
      const failures = items.flatMap((item, index) => this.failureOf(item.name, outcomes[index]))
      const label = this.ports.t('did.trash', { what: this.nameOf(gone) })
      this.settle(gone.length === 0 ? undefined : label, outcomes.flatMap(outcome => outcome.ok ? [outcome.value] : []), failures)
      if (gone.length > 0) this.ports.controls()?.select(after === undefined ? [] : [after], true)
    })
  }

  /**
   * Take the last step back, or do the last one taken back again. A step that cannot be turned around whole is not tried
   * again: what was turned around of it can be done the other way.
   * @param way - which of the two.
   */
  async travel(way: 'undo' | 'redo'): Promise<void> {
    const { t } = this.ports
    await this.alone(async () => {
      const step = this.history.take(way)
      if (step === undefined) {
        this.tell(t(way === 'undo' ? 'undo.none' : 'redo.none'))
        return
      }
      const turned: Change[] = []
      let failure: FailedItem | undefined
      let isChangedSinceMade = false
      for (const change of step.changes.toReversed()) {
        const outcome = await this.ports.disk.turnAround(change)
        if (!outcome.ok) {
          isChangedSinceMade = change.type === 'added' && change.isNew === true && outcome.code === 'file-change/changed-since'
          failure = { name: workspaceTitleOf(this.pathOf(placeAfter(change))), reason: this.reasonOf(outcome.code) }
          break
        }
        turned.push(outcome.value)
      }
      this.history.turned(way, { label: step.label, changes: turned })
      this.changed(turned)
      const left = turned.filter(change => change.type !== 'trashed').map(change => this.pathOf(placeAfter(change)))
      if (left.length > 0) this.ports.controls()?.select(left, true)
      if (failure === undefined) this.tell(t(way === 'undo' ? 'did.undo' : 'did.redo', { label: step.label }))
      else if (isChangedSinceMade) this.tell(t('undo.changedSinceMade', { name: failure.name }), { isBad: true, failures: [failure] })
      else this.tell(t(way === 'undo' ? 'undo.failed' : 'redo.failed', { label: step.label }), { isBad: true, failures: [failure] })
    })
  }

  /** Tell something in the strip at the bottom of the tree. @param key - the words. */
  say(key: FilesLocaleKey): void {
    this.tell(this.ports.t(key))
  }

  /** Put the notice away. */
  hush(): void {
    clearTimeout(this.noticeTimer)
    this.update({ notice: undefined })
  }

  /**
   * Keep the notice while it is being read.
   * @param isRead - whether it is.
   */
  holdNotice(isRead: boolean): void {
    clearTimeout(this.noticeTimer)
    if (!isRead) this.startNoticeTimer()
  }

  private async create({ folder, isFolder }: Extract<Naming, { type: 'create' }>, text: string, isFromKeyboard: boolean): Promise<void> {
    const asksForFolder = isFolder || text.endsWith('/')
    const path = text.replace(/\/$/u, '')
    const outcome = await this.ports.disk.create({ folder: this.placeOf(folder), path, isFolder: asksForFolder })
    if (!outcome.ok) {
      this.settle(undefined, [], this.failureOf(path, outcome))
      return
    }
    this.settle(this.ports.t('did.create', { name: path }), [outcome.value], [])
    const made = pathIn(folder, path)
    for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) this.ports.controls()?.openDirectory(pathIn(folder, path.slice(0, at)))
    this.ports.controls()?.select([made], isFromKeyboard && asksForFolder)
    if (!asksForFolder) this.ports.openFile(made)
  }

  private async rename(item: TreeItem, name: string, isFromKeyboard: boolean): Promise<void> {
    const folder = folderPathOf(item.path)
    const outcome = await this.ports.disk.transfer(
      { mode: 'move', source: this.placeOf(item.path), folder: this.placeOf(folder), name, onTaken: { type: 'fail' } },
      this.closing.signal, () => {},
    )
    if (!outcome.ok) {
      this.settle(undefined, [], this.failureOf(item.name, outcome))
      this.ports.controls()?.select([item.path], isFromKeyboard)
      return
    }
    this.settle(this.ports.t('did.rename', { from: item.name, to: name }), outcome.value.changes, [])
    this.ports.controls()?.select([pathIn(folder, name)], isFromKeyboard)
  }

  /** Move or copy items one after another. @returns whether any of them came. */
  private async bring(bringing: Bringing): Promise<boolean> {
    const { into, mode, root } = bringing
    const items = root === undefined ? await this.asOnDisk(bringing.items) : bringing.items
    const stopping = new AbortController()
    let job: Job = { mode, name: '', done: 0, total: items.length, stop: () => { stopping.abort() } }
    let isShown = false
    const report = (change: Partial<Job>): void => {
      job = { ...job, ...change }
      if (isShown) this.update({ job })
    }
    const showing = setTimeout(() => {
      isShown = true
      this.update({ job })
    }, JOB_SHOWN_AFTER_MS)
    const carrying = new Carrying({
      disk: this.ports.disk, mode, copyWord: this.ports.t('name.copyWord'),
      signal: AbortSignal.any([stopping.signal, this.closing.signal]),
      ask: taken => this.askTaken(taken),
      onItem: (name) => { report({ name }) },
      // One item is told by the files in it, several by the items.
      onFile: (done, total) => { if (items.length === 1) report({ done, total }) },
    })
    const placed: string[] = []
    try {
      for (const [index, item] of items.entries()) {
        if (carrying.isStopped) break
        if (items.length > 1) report({ done: index })
        const home = folderPathOf(item.path)
        const isBeside = into === undefined || spelledApart(into) === spelledApart(home)
        // Moving an entry to where it is changes nothing.
        if (isBeside && mode === 'move') continue
        const carried = { name: item.name, place: this.placeOf(item.path, root ?? home) }
        const at = await carrying.bring(carried, this.placeOf(into ?? home), { isBeside, hasMore: index < items.length - 1 })
        if (at !== undefined) placed.push(this.pathOf(at))
      }
    } finally {
      clearTimeout(showing)
      this.update({ job: undefined })
    }
    const failures = carrying.failures.map(({ name, code }) => ({ name, reason: this.reasonOf(code) }))
    const label = this.broughtLabel(mode, placed, into)
    this.settle(placed.length === 0 ? undefined : label, carrying.changes, failures, carrying.isStopped)
    if (placed.length === 0) return false
    if (into !== undefined) this.ports.controls()?.openDirectory(into)
    this.ports.controls()?.select(placed, true)
    return true
  }

  /** Another program's files under the names they have on disk, which a copy keeps and undoing gives back. */
  private async asOnDisk(items: readonly TreeItem[]): Promise<readonly TreeItem[]> {
    const namesIn = new Map<string, readonly string[]>()
    const found: TreeItem[] = []
    for (const item of items) {
      const apart = spelledApart(item.name)
      const hasOneSpelling = apart === item.name.normalize('NFC')
      if (hasOneSpelling) {
        found.push(item)
        continue
      }
      const home = folderPathOf(item.path)
      let names = namesIn.get(home)
      if (names === undefined) {
        const listed = await this.ports.disk.contents({ root: home, path: '' })
        names = listed.ok ? listed.value.names : []
        namesIn.set(home, names)
      }
      const alike = names.includes(item.name) ? [item.name] : names.filter(name => spelledApart(name) === apart)
      // Which of several was meant nobody knows: under its own name it is not found, rather than another one taken.
      const [name = item.name] = alike.length === 1 ? alike : []
      found.push({ ...item, name, path: pathIn(home, name) })
    }
    return found
  }

  private broughtLabel(mode: Bringing['mode'], placed: readonly string[], into: string | undefined): string {
    const { t } = this.ports
    const what = this.nameOf(placed.map(path => ({ name: workspaceTitleOf(path) })))
    if (into === undefined) return t('did.duplicate', { what })
    return t(mode === 'move' ? 'did.moveTo' : 'did.copyTo', { what, folder: workspaceTitleOf(into) || into })
  }

  private async askTaken({ name, folder, clash, hasMore }: TakenName): Promise<TakenDecision> {
    const answered = await new Promise<TakenDecision>((resolve) => {
      const path = this.pathOf(folder)
      this.update({
        question: {
          name, folder: workspaceTitleOf(path) || path, clash, hasMore,
          answer: (answer, isForAll) => { resolve({ answer, isForAll }) },
        },
      })
    })
    this.update({ question: undefined })
    return answered
  }

  /** Run a command unless another is running, which it does not wait for. */
  private async alone(command: () => Promise<void>): Promise<void> {
    if (this.isBusy) {
      this.tell(this.ports.t('busy'))
      return
    }
    this.isBusy = true
    try {
      await command()
    } finally {
      this.isBusy = false
    }
  }

  /** Record what a command did and tell what it came to. */
  private settle(label: string | undefined, changes: readonly Change[], failures: readonly FailedItem[], isCut = false): void {
    const { t } = this.ports
    this.changed(changes)
    this.history.did({ label: label ?? t('failed.count', { count: String(failures.length) }), changes })
    const said = label ?? (failures.length > 0 ? t('failed.count', { count: String(failures.length) }) : t('did.nothing'))
    const isPartly = label !== undefined && failures.length > 0
    const text = isPartly ? t('failed.partly', { label: said, count: String(failures.length) }) : said
    this.tell(isCut ? t('did.stopped', { label: text }) : text, { isBad: failures.length > 0, failures, canUndo: changes.length > 0 })
  }

  private changed(changes: readonly Change[]): void {
    if (changes.length === 0) return
    this.ports.onChanged(changes)
    this.ports.controls()?.searchChanged()
  }

  private tell(text: string, { isBad = false, failures = [], canUndo = false }: Partial<Omit<EditingNotice, 'text'>> = {}): void {
    if (this.closing.signal.aborted) return
    this.update({ notice: { text, isBad, failures, canUndo } })
    this.startNoticeTimer()
  }

  private startNoticeTimer(): void {
    clearTimeout(this.noticeTimer)
    const { notice } = this.source.getSnapshot()
    if (notice !== undefined && notice.failures.length === 0) this.noticeTimer = setTimeout(() => { this.hush() }, NOTICE_MS)
  }

  private update(change: Partial<EditingView>): void {
    this.source.set({ ...this.source.getSnapshot(), ...change })
  }

  /** The search's results are no place to make something in. */
  private showTree(): void {
    this.ports.controls()?.endSearch()
  }

  private placeOf(path: string, root = this.ports.directory() ?? ''): TreePlace {
    return { root, path: path === root ? '' : relativeDirectoryUnder(root, path) ?? path }
  }

  private pathOf({ root, path }: TreePlace): string {
    return path === '' ? root : pathIn(root, path)
  }

  private nameOf(items: readonly { readonly name: string }[]): string {
    const { t } = this.ports
    return items.length === 1 ? t('what.one', { name: items[0]?.name ?? '' }) : t('what.many', { count: String(items.length) })
  }

  private failureOf(name: string, outcome: { readonly ok: boolean; readonly code?: ChangeFailure } | undefined): FailedItem[] {
    return outcome?.ok === true ? [] : [{ name, reason: this.reasonOf(outcome?.code ?? 'unreachable') }]
  }

  private reasonOf(code: ChangeFailure): string {
    const { t } = this.ports
    switch (code) {
      case 'file-change/not-found': return t('reason.notFound')
      case 'file-change/not-a-folder': return t('reason.notFolder')
      case 'file-change/no-permission': return t('reason.noPermission')
      case 'file-change/name-taken': return t('reason.nameTaken')
      case 'file-change/invalid-name': return t('reason.invalidName')
      case 'file-change/outside': return t('reason.outside')
      case 'file-change/into-itself': return t('reason.intoItself')
      case 'file-change/protected': return t('reason.protected')
      case 'file-change/unsupported': return t('reason.unsupported')
      case 'file-change/disk-full': return t('reason.diskFull')
      case 'file-change/trash-unavailable': return t('reason.trashUnavailable')
      case 'file-change/trash-emptied': return t('reason.trashEmptied')
      case 'file-change/changed-since': return t('reason.changedSince')
      case 'file-change/source-left': return t('reason.sourceLeft')
      case 'file-change/clipboard-unavailable':
      case 'file-change/failed':
      case 'unreachable': return t('reason.failed')
    }
  }
}
