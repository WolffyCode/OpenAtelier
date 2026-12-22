/**
 * Making, moving, copying, trashing and putting back the items of a tree. Nothing here takes the place of an item that
 * is there unless it was asked to, and then that one goes to the trash. What failed half way is taken back where it can
 * be, and told apart where it cannot.
 * @module
 */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { COPYING_FOLDER } from '../copying-folder.ts'
import type {
  CreatedEntry, CreateRequest, FolderContents, ItemKind, ItemMark, MarkedPlace, OnTaken, PictureRequest, RestoreResult,
  TransferFrame, TransferRequest, TrashReceipt, TrashResult, TreePlace, WrittenFile,
} from '../types.ts'
import type { PutOnClipboard } from './clipboard.ts'
import { copyItem } from './copy.ts'
import { failure, failureOf, systemCodeOf } from './failures.ts'
import { assertMarked, isAmong, markOf, placeAndHolders, type MarkKind } from './marks.ts'
import { firstFree, nameOnDisk, namesBeside } from './names.ts'
import { absentWhenMissing, assertName, folderToChange, isThere, itemToChange, NAME_SEPARATOR, type ItemPlace } from './places.ts'
import { putInPlace } from './put-in-place.ts'
import { leaveWhenUsed, stagingPlace } from './staging.ts'
import type { MoveToTrash, TrashedItem } from './trash.ts'

/** What the changes need of the computer. */
export interface FileChangesOptions {
  readonly moveToTrash: MoveToTrash
  readonly putOnClipboard: PutOnClipboard
  /** Folders that stay: they, and whatever holds them, are neither moved nor trashed. */
  readonly protectedFolders: readonly string[]
  /** Tells the Host's log of an error the browser is only given a code for. */
  readonly report: (error: unknown) => void
}

/** An item in the trash: where it is, and where it was. */
interface Trashed {
  readonly path: string
  readonly original: string
  readonly mark: ItemMark
}

/** An item that may go to the trash. */
interface GoingToTrash {
  readonly path: string
  readonly mark: ItemMark
}

/** A transfer whose names and folders are found and allowed. */
interface PlannedTransfer {
  readonly mode: TransferRequest['mode']
  readonly source: ItemPlace
  readonly info: Stats
  readonly folder: string
  readonly name: string
  readonly onTaken: OnTaken
}

/** An item put where it was asked to go. */
interface Settled {
  readonly name: string
  readonly mark: ItemMark
  readonly replaced?: TrashReceipt
}

/** How often a name is chosen again when something else takes it in between. */
const NAME_ATTEMPTS = 5
const TAKEN_CODES: ReadonlySet<unknown> = new Set(['EEXIST', 'ENOTEMPTY', 'file-change/name-taken'])

/** What systems write into the folders they show, and the application while it copies. */
const OF_NOBODY: ReadonlySet<string> = new Set(['.DS_Store', 'Thumbs.db', COPYING_FOLDER])
/** What every PNG begins with. */
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

async function namesIn(folder: string): Promise<readonly string[]> {
  const names = await readdir(folder)
  return names.filter(name => !OF_NOBODY.has(name)).toSorted()
}

function kindOf(info: Stats): ItemKind {
  return info.isDirectory() ? 'folder' : 'other'
}

function isTaken(error: unknown): boolean {
  return TAKEN_CODES.has(systemCodeOf(error))
}

/** The changes of every tree of this Host. */
export class FileChanges {
  private readonly trashed = new Map<TrashReceipt, Trashed>()

  /** @param options - the trash and what must stay. */
  constructor(private readonly options: FileChangesOptions) {}

  /**
   * Make an empty file or a folder, and the folders on the way.
   * @param request - what, and where.
   * @returns how much of the way was there.
   * @throws `file-change/name-taken` when the last name is there; the folders made on the way are gone again then.
   */
  async create({ folder, path, isFolder }: CreateRequest): Promise<CreatedEntry> {
    const names = path.split(NAME_SEPARATOR)
    for (const name of names) assertName(name)
    let parent = await folderToChange(folder)
    let existing = 0
    let first: string | undefined
    const made: string[] = []
    try {
      for (const [index, name] of names.entries()) {
        const at = join(parent, name)
        const isLast = index === names.length - 1
        if (!isLast && await isThere(at)) {
          // What is there may be a link out of the tree, or no folder.
          const way = [folder.path, ...names.slice(0, index + 1)].filter(part => part !== '')
          parent = await folderToChange({ root: folder.root, path: way.join(NAME_SEPARATOR) })
          existing += 1
          continue
        }
        first ??= at
        if (isLast && !isFolder) {
          await writeFile(at, '', { flag: 'wx' })
          break
        }
        await mkdir(at)
        made.push(at)
        parent = at
      }
      return { existing, mark: await markOf(first ?? parent, 'content') }
    } catch (error) {
      // Only what is still empty: something else may have used a folder already.
      for (const folderMade of made.toReversed()) await rmdir(folderMade).catch(leaveWhenUsed)
      throw failureOf(error, path)
    }
  }

  /**
   * What is in a folder, to bring it together with another one by one.
   * @param place - the folder.
   * @returns the names in it, without what the system writes into every folder.
   */
  async contents(place: TreePlace): Promise<FolderContents> {
    const folder = await folderToChange(place)
    try {
      const names = await namesIn(folder)
      if (names.length > 0) return { names }
      const emptyMark = await markOf(folder, 'content')
      // What came before the mark was taken is part of it, so it is looked for again.
      const later = await namesIn(folder)
      return later.length > 0 ? { names: later } : { names, emptyMark }
    } catch (error) {
      throw failureOf(error, place.path)
    }
  }

  /**
   * Write a picture into a new file.
   * @param request - the picture, and where it goes.
   * @returns what the file is called.
   */
  async writePicture({ folder: place, name, data }: PictureRequest): Promise<WrittenFile> {
    assertName(name)
    const picture = Buffer.from(data, 'base64')
    if (!picture.subarray(0, PNG_START.length).equals(PNG_START)) throw failure('file-change/unsupported', name)
    const folder = await folderToChange(place)
    const beside = namesBeside(name, false, undefined)
    for (let attempt = 1, next = name; ; attempt += 1) {
      const at = join(folder, next)
      try {
        await writeFile(at, picture, { flag: 'wx' })
        return { name: next, mark: await markOf(at, 'content') }
      } catch (error) {
        if (!isTaken(error) || attempt === NAME_ATTEMPTS) throw failureOf(error, name)
        next = await firstFree(folder, beside)
      }
    }
  }

  /**
   * Offer items to other programs, which can paste them.
   * @param places - the items.
   * @throws `file-change/not-found` when one is gone, and `file-change/clipboard-unavailable`.
   */
  async offer(places: readonly TreePlace[]): Promise<void> {
    const paths: string[] = []
    for (const place of places) {
      const { path } = await itemToChange(place)
      if (!await isThere(path)) throw failure('file-change/not-found', path)
      paths.push(path)
    }
    await this.options.putOnClipboard(paths)
  }

  /**
   * Move or copy one item.
   * @param request - what, where to and under which name.
   * @param signal - stops a copy; what was copied so far is taken away.
   * @returns how far it is, and at last what it is called there.
   */
  async* transfer(request: TransferRequest, signal: AbortSignal): AsyncGenerator<TransferFrame> {
    try {
      const planned = await this.plan(request)
      if (request.mode === 'copy') yield* this.copy(planned, signal)
      else yield* this.move(planned, signal)
    } catch (error) {
      signal.throwIfAborted()
      throw failureOf(error, request.source.path)
    }
  }

  /**
   * Move items to the trash.
   * @param places - the items, each with what it must still be when that matters.
   * @returns what became of each, in their order; one that failed does not hold up the others.
   */
  async trash(places: readonly MarkedPlace[]): Promise<readonly TrashResult[]> {
    const results = new Map<TreePlace, TrashResult>()
    const allowed: (GoingToTrash & { readonly place: TreePlace })[] = []
    const protectedPlaces = await this.protectedPlaces()
    for (const place of places) {
      try {
        const { path } = await itemToChange(place)
        if (await isAmong(path, protectedPlaces)) throw failure('file-change/protected', path)
        await assertMarked(path, place.expected)
        allowed.push({ place, path, mark: await markOf(path, 'item') })
      } catch (error) {
        results.set(place, { status: 'failed', code: failureOf(error, place.path).code })
      }
    }
    const receipts = await this.putInTrash(allowed)
    for (const [index, { place }] of allowed.entries()) results.set(place, receipts[index] as TrashResult)
    return places.map(place => results.get(place) as TrashResult)
  }

  /**
   * Put items back where they were.
   * @param receipts - what {@link trash} or a transfer gave for them.
   * @returns what became of each, in their order. Nothing is put back over an item that is there now.
   */
  async restore(receipts: readonly TrashReceipt[]): Promise<readonly RestoreResult[]> {
    const results: RestoreResult[] = []
    for (const receipt of receipts) {
      try {
        results.push({ status: 'restored', ...await this.restoreOne(receipt) })
      } catch (error) {
        results.push({ status: 'failed', code: failureOf(error, receipt).code })
      }
    }
    return results
  }

  private async restoreOne(receipt: TrashReceipt): Promise<WrittenFile> {
    const item = this.trashed.get(receipt)
    if (item === undefined || !await isThere(item.path)) throw failure('file-change/trash-emptied', receipt)
    // The trash gives a name it has taken once to whatever comes next.
    await assertMarked(item.path, item.mark)
    // A folder on the way may be a link to somewhere else by now.
    const folder = dirname(item.original)
    if (await realpath(folder) !== folder) throw failure('file-change/outside', item.original)
    // Every disk has a trash of its own, so this never crosses over to another.
    await putInPlace(item.path, item.original)
    this.trashed.delete(receipt)
    return { name: basename(item.original), mark: await markOf(item.original, 'content') }
  }

  private async plan({ mode, source: sourcePlace, folder: folderPlace, name, onTaken }: TransferRequest): Promise<PlannedTransfer> {
    assertName(name)
    const source = await itemToChange(sourcePlace)
    const folder = await folderToChange(folderPlace)
    const info = await lstat(source.path)
    await assertMarked(source.path, sourcePlace.expected)
    if (mode !== 'copy' && await isAmong(source.path, await this.protectedPlaces())) throw failure('file-change/protected', source.path)
    if (await isAmong(source.path, await placeAndHolders(folder))) throw failure('file-change/into-itself', source.path)
    const planned: PlannedTransfer = { mode, source, info, folder, name, onTaken }
    if (onTaken.type === 'fail') await this.assertFree(planned)
    return planned
  }

  /** Say that a name is taken before anything is copied for it; it is asked again when the item is put there. */
  private async assertFree({ mode, info, folder, name }: PlannedTransfer): Promise<void> {
    const target = join(folder, name)
    const occupant = await lstat(target).catch(absentWhenMissing)
    if (occupant === undefined) return
    // An item in its own way is where it goes, or gets a name that differs in case alone.
    const isItself = occupant.ino === info.ino && occupant.dev === info.dev
    if (mode === 'move' && isItself) return
    throw failure('file-change/name-taken', target, undefined, { occupant: kindOf(occupant), source: kindOf(info) })
  }

  private async* move(planned: PlannedTransfer, signal: AbortSignal): AsyncGenerator<TransferFrame> {
    const { source, info, folder, name } = planned
    if (join(folder, name) === source.path) {
      yield { type: 'done', name, mark: await markOf(source.path, 'item') }
      return
    }
    const isOnSameDisk = info.dev === (await stat(folder)).dev
    if (isOnSameDisk) {
      yield { type: 'done', ...await this.settle(planned, source.path, 'item') }
      return
    }
    yield* this.copy(planned, signal)
    await rm(source.path, { recursive: true }).catch((error: unknown) => { throw failure('file-change/source-left', source.path, error) })
  }

  private async* copy(planned: PlannedTransfer, signal: AbortSignal): AsyncGenerator<TransferFrame> {
    const staged = await stagingPlace(planned.folder)
    try {
      for await (const { done, total } of copyItem(planned.source.path, staged.path, signal)) yield { type: 'progress', done, total }
      signal.throwIfAborted()
      yield { type: 'done', ...await this.settle(planned, staged.path, planned.mode === 'copy' ? 'content' : 'item') }
    } finally {
      await staged.clear()
    }
  }

  /** Put what is ready where it was asked to go, and mark it for the way back. */
  private async settle(planned: PlannedTransfer, ready: string, kind: MarkKind): Promise<Settled> {
    const { name, replaced } = await this.place(planned, ready)
    return { name, mark: await markOf(join(planned.folder, name), kind), ...replaced === undefined ? {} : { replaced } }
  }

  /** By what was asked for a taken name. */
  private async place(planned: PlannedTransfer, ready: string): Promise<Omit<Settled, 'mark'>> {
    const { folder, name, onTaken } = planned
    if (onTaken.type === 'replace') return this.replace(planned, ready)
    if (onTaken.type === 'fail') {
      const target = join(folder, name)
      await putInPlace(ready, target).catch((error: unknown) => this.sayWhatIsThere(error, target, planned.info))
      return { name }
    }
    const beside = namesBeside(name, planned.info.isDirectory(), onTaken.word)
    for (let attempt = 1, next = await isThere(join(folder, name)) ? await firstFree(folder, beside) : name; ; attempt += 1) {
      try {
        await putInPlace(ready, join(folder, next))
        return { name: next }
      } catch (error) {
        if (!isTaken(error) || attempt === NAME_ATTEMPTS) throw error
        next = await firstFree(folder, beside)
      }
    }
  }

  /** For `catch` on putting something in a place that may be taken. */
  private async sayWhatIsThere(error: unknown, target: string, info: Stats): Promise<never> {
    const occupant = isTaken(error) ? await lstat(target).catch(absentWhenMissing) : undefined
    if (occupant === undefined) throw error
    throw failure('file-change/name-taken', target, error, { occupant: kindOf(occupant), source: kindOf(info) })
  }

  private async replace({ source, folder, name }: PlannedTransfer, ready: string): Promise<Omit<Settled, 'mark'>> {
    const target = join(folder, name)
    if (!await isThere(target)) {
      await putInPlace(ready, target)
      return { name }
    }
    // The one in the way is the item itself, or holds it.
    if (await isAmong(target, await placeAndHolders(source.path))) throw failure('file-change/into-itself', source.path)
    if (await isAmong(target, await this.protectedPlaces())) throw failure('file-change/protected', target)
    // It goes, and comes back, under its own spelling and not that of what replaces it.
    const occupant = join(folder, await nameOnDisk(folder, name))
    const [replaced] = await this.putInTrash([{ path: occupant, mark: await markOf(occupant, 'item') }])
    if (replaced?.status !== 'trashed') throw failure(replaced?.code ?? 'file-change/failed', target)
    try {
      await putInPlace(ready, target)
    } catch (error) {
      await this.restoreOne(replaced.receipt).catch((restoring: unknown) => {
        this.options.report(restoring)
        throw failure(failureOf(error, target).code, target, error, { replaced: replaced.receipt })
      })
      throw error
    }
    return { name, replaced: replaced.receipt }
  }

  private async putInTrash(items: readonly GoingToTrash[]): Promise<readonly TrashResult[]> {
    if (items.length === 0) return []
    const moved = await this.options.moveToTrash(items.map(({ path }) => path)).catch((error: unknown): readonly TrashedItem[] => {
      this.options.report(error)
      return []
    })
    return items.map(({ path: original, mark }, index): TrashResult => {
      const item = moved[index]
      if (item === undefined || !('path' in item)) return { status: 'failed', code: item?.code ?? 'file-change/failed' }
      const receipt = randomUUID()
      this.trashed.set(receipt, { path: item.path, original, mark })
      return { status: 'trashed', receipt }
    })
  }

  /** What stays, with all that holds it. A link is asked about itself: one to a folder that must stay can go. */
  private async protectedPlaces(): Promise<ReadonlySet<string>> {
    const places = new Set<string>()
    for (const folder of this.options.protectedFolders) {
      const real = await realpath(folder).catch(absentWhenMissing)
      if (real === undefined) continue
      for (const place of await placeAndHolders(real)) places.add(place)
    }
    return places
  }
}
