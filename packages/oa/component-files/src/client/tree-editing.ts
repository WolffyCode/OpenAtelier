/**
 * Changing files from a tree tab (目录树规格 3.5 to 3.7): naming new and old entries in place, cutting, copying and
 * pasting, duplicating, the trash, and taking all of it back. One thing at a time; what it asks, how far it is and what it
 * came to is the tab's {@link EditingView}.
 * @module
 */
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { entryOrder } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import { relativeDirectoryUnder, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { OnTaken, TreePlace } from '../types.ts'
import type { FilesClipboard, HeldFiles, TreeItem } from './clipboard.ts'
import type { ChangeFailure, Disk } from './disk.ts'
import { History, type Change } from './history.ts'
import type { FilesTranslate } from './menu.ts'
import { checkNewName, checkOtherName, type NameVerdict } from './names.ts'
import { folderPathOf, pathIn } from './paths.ts'

/** An entry being named in the tree. */
export type Naming =
  | { readonly type: 'create'; readonly folder: string; readonly isFolder: boolean }
  | { readonly type: 'rename'; readonly item: TreeItem }

/** What the user can answer when a name is taken. */
export type TakenAnswer = 'keep-both' | 'replace' | 'skip' | 'stop'

/** A question over the tree, which waits for its answer. */
export interface TakenQuestion {
  readonly name: string
  /** What the folder it goes into is called. */
  readonly folder: string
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
  /** The order the tree shows its folders in. */
  readonly order: () => WorkspaceDirectoryOrder
  readonly disk: Disk
  readonly clipboard: FilesClipboard
  /** Open a file that was just made. */
  readonly openFile: (path: string) => void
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
  /** The absolute path of the directory of the tree they come from. */
  readonly root: string
  readonly items: readonly TreeItem[]
  /** The absolute path of the folder they go into; each stays in its own when undefined, as a duplicate. */
  readonly into: string | undefined
}

/** How far a {@link Bringing} is. */
interface Progress {
  readonly changes: Change[]
  readonly placed: string[]
  readonly failures: FailedItem[]
  /** Answers given for every item of a kind. */
  readonly remembered: Map<'file' | 'folder', OnTaken | 'skip'>
  isStopped: boolean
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
    this.ports.clipboard.hold({ mode, root, items })
    this.tell(this.ports.t(mode === 'cut' ? 'did.cut' : 'did.copy', { what: this.nameOf(items) }))
  }

  /**
   * Paste what is held into a folder.
   * @param into - the folder's absolute path.
   * @param isMoving - move copied entries too.
   */
  async paste(into: string, isMoving = false): Promise<void> {
    const held = this.ports.clipboard.held.getSnapshot()
    if (held === undefined) return
    const { root, items } = held
    const mode = isMoving || held.mode === 'cut' ? 'move' : 'copy'
    await this.alone(async () => {
      const hasMoved = await this.bring({ mode, root, items, into })
      if (mode === 'move' && hasMoved) this.ports.clipboard.release(held)
    })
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
   * Move entries to the trash, and go on to the entry after them.
   * @param items - the entries.
   */
  async trash(items: readonly TreeItem[]): Promise<void> {
    if (items.length === 0) return
    await this.alone(async () => {
      const after = this.entryAfter(items)
      const outcomes = await this.ports.disk.trash(items.map(item => this.placeOf(item.path)))
      const gone = items.filter((_, index) => outcomes[index]?.ok === true)
      const failures = items.flatMap((item, index) => this.failureOf(item.name, outcomes[index]))
      const label = this.ports.t('did.trash', { what: this.nameOf(gone) })
      this.settle(gone.length === 0 ? undefined : label, outcomes.flatMap(outcome => outcome.ok ? [outcome.value] : []), failures)
      if (gone.length > 0 && after !== undefined) this.ports.controls()?.select([after], true)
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
      const left = turned.filter(change => change.type !== 'trashed').map(change => this.pathOf(placeAfter(change)))
      this.ports.controls()?.select(left, true)
      if (failure === undefined) this.tell(t(way === 'undo' ? 'did.undo' : 'did.redo', { label: step.label }))
      else if (isChangedSinceMade) this.tell(t('undo.changedSinceMade', { name: failure.name }), { isBad: true, failures: [failure] })
      else this.tell(t(way === 'undo' ? 'undo.failed' : 'redo.failed', { label: step.label }), { isBad: true, failures: [failure] })
    })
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
    const { items, into, mode } = bringing
    const stopping = new AbortController()
    const signal = AbortSignal.any([stopping.signal, this.closing.signal])
    const progress: Progress = { changes: [], placed: [], failures: [], remembered: new Map(), isStopped: false }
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
    try {
      for (const [index, item] of items.entries()) {
        if (progress.isStopped || signal.aborted) break
        report({ name: item.name, ...items.length === 1 ? {} : { done: index } })
        // One item is told by the files in it, several by the items.
        const onFile = items.length === 1 ? (done: number, total: number) => { report({ done, total }) } : () => {}
        await this.bringOne(bringing, item, index < items.length - 1, progress, signal, onFile)
      }
    } finally {
      clearTimeout(showing)
      this.update({ job: undefined })
    }
    const { placed, failures, changes } = progress
    const label = this.broughtLabel(mode, placed, into)
    const isCut = progress.isStopped || signal.aborted
    this.settle(placed.length === 0 ? undefined : label, changes, failures, isCut)
    if (placed.length === 0) return false
    if (into !== undefined) this.ports.controls()?.openDirectory(into)
    this.ports.controls()?.select(placed, true)
    return true
  }

  private broughtLabel(mode: Bringing['mode'], placed: readonly string[], into: string | undefined): string {
    const { t } = this.ports
    const what = this.nameOf(placed.map(path => ({ name: workspaceTitleOf(path) })))
    if (into === undefined) return t('did.duplicate', { what })
    return t(mode === 'move' ? 'did.moveTo' : 'did.copyTo', { what, folder: workspaceTitleOf(into) || into })
  }

  private async bringOne(
    { mode, root, into }: Bringing, item: TreeItem, hasMore: boolean, progress: Progress, signal: AbortSignal,
    onFile: (done: number, total: number) => void,
  ): Promise<void> {
    const home = folderPathOf(item.path)
    const folder = into ?? home
    const isAtHome = folder === home
    // Moving an entry to where it is changes nothing.
    if (isAtHome && mode === 'move') return
    const besides: OnTaken = { type: 'keep-both', word: this.ports.t('name.copyWord') }
    const kind = item.isFolder ? 'folder' : 'file'
    let onTaken: OnTaken = isAtHome ? besides : { type: 'fail' }
    for (;;) {
      const request = { mode, source: this.placeOf(item.path, root), folder: this.placeOf(folder), name: item.name, onTaken } as const
      const outcome = await this.ports.disk.transfer(request, signal, onFile)
      if (outcome.ok) {
        progress.changes.push(...outcome.value.changes)
        progress.placed.push(this.pathOf(outcome.value.at))
        return
      }
      if (signal.aborted) return
      if (outcome.code !== 'file-change/name-taken' || onTaken.type !== 'fail') {
        progress.changes.push(...outcome.changes ?? [])
        progress.failures.push(...this.failureOf(item.name, outcome))
        return
      }
      const remembered = progress.remembered.get(kind)
      const answered = remembered ?? await this.askTaken(item, folder, hasMore, kind, progress)
      if (answered === 'skip') return
      onTaken = answered.type === 'keep-both' ? besides : answered
    }
  }

  private async askTaken(
    item: TreeItem, folder: string, hasMore: boolean, kind: 'file' | 'folder', progress: Progress,
  ): Promise<OnTaken | 'skip'> {
    const { answer, isForAll } = await new Promise<{ readonly answer: TakenAnswer; readonly isForAll: boolean }>((resolve) => {
      this.update({
        question: {
          name: item.name, folder: workspaceTitleOf(folder) || folder, hasMore,
          answer: (given, forAll) => { resolve({ answer: given, isForAll: forAll }) },
        },
      })
    })
    this.update({ question: undefined })
    if (answer === 'stop') {
      progress.isStopped = true
      return 'skip'
    }
    const settled = answer === 'skip' ? 'skip' : { type: answer } as const
    if (isForAll) progress.remembered.set(kind, settled)
    return settled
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
    this.history.did({ label: label ?? t('failed.count', { count: String(failures.length) }), changes })
    const said = label ?? (failures.length > 0 ? t('failed.count', { count: String(failures.length) }) : t('did.nothing'))
    const isPartly = label !== undefined && failures.length > 0
    const text = isPartly ? t('failed.partly', { label: said, count: String(failures.length) }) : said
    this.tell(isCut ? t('did.stopped', { label: text }) : text, { isBad: failures.length > 0, failures, canUndo: changes.length > 0 })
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

  /** The entry the keyboard goes to once others are gone: the next of their folder, the one before, or the folder. */
  private entryAfter(items: readonly TreeItem[]): string | undefined {
    const last = items.at(-1)
    if (last === undefined) return undefined
    const folder = folderPathOf(last.path)
    const gone = new Set(items.map(item => item.path))
    const entries = this.ports.controls()?.listedIn(folder) ?? []
    const siblings = entries.toSorted(entryOrder(this.ports.order())).map(entry => pathIn(folder, entry.name))
    const at = Math.max(siblings.indexOf(last.path), 0)
    const isLeft = (path: string): boolean => !gone.has(path)
    return siblings.slice(at).find(isLeft) ?? siblings.slice(0, at).findLast(isLeft)
      ?? (folder === this.ports.directory() ? undefined : folder)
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
      case 'file-change/failed':
      case 'unreachable': return t('reason.failed')
    }
  }
}
