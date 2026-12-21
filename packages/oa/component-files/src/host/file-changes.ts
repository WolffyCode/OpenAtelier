/**
 * Making, moving, copying, trashing and putting back the items of a tree. Nothing here takes the place of an item that
 * is there unless it was asked to, and then that one goes to the trash. What failed half way is taken back where it can
 * be, and told apart where it cannot.
 * @module
 */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { dirname, join } from 'node:path'
import { COPYING_FOLDER } from '../copying-folder.ts'
import type {
  CreatedEntry, CreateRequest, OnTaken, RestoreResult, TransferFrame, TransferRequest, TrashReceipt, TrashResult, TreePlace,
} from '../types.ts'
import { copyItem } from './copy.ts'
import { failure, failureOf, systemCodeOf } from './failures.ts'
import { firstFree, namesBeside } from './names.ts'
import { absentWhenMissing, assertName, folderToChange, isThere, isWithin, itemToChange, NAME_SEPARATOR, type ItemPlace } from './places.ts'
import { putInPlace } from './put-in-place.ts'
import type { MoveToTrash, TrashedItem } from './trash.ts'

/** What the changes need of the computer. */
export interface FileChangesOptions {
  readonly moveToTrash: MoveToTrash
  /** Folders that stay: they, and whatever holds them, are neither moved nor trashed. */
  readonly protectedFolders: readonly string[]
  /** Tells the Host's log of an error the browser is only given a code for. */
  readonly report: (error: unknown) => void
}

/** An item in the trash: where it is, and where it was. */
interface Trashed {
  readonly path: string
  readonly original: string
}

/** A transfer whose names and folders are found and allowed. */
interface PlannedTransfer {
  readonly source: ItemPlace
  readonly info: Stats
  readonly folder: string
  readonly name: string
  readonly onTaken: OnTaken
}

/** An item put where it was asked to go. */
interface Settled {
  readonly name: string
  readonly replaced?: TrashReceipt
}

/** How often a name is chosen again when something else takes it in between. */
const NAME_ATTEMPTS = 5
const TAKEN_CODES: ReadonlySet<unknown> = new Set(['EEXIST', 'ENOTEMPTY', 'file-change/name-taken'])

function isTaken(error: unknown): boolean {
  return TAKEN_CODES.has(systemCodeOf(error))
}

/** For `catch` on taking a folder away: one that has something in it, or is gone already, is left. */
function leaveWhenUsed(error: unknown): void {
  if (!isTaken(error)) absentWhenMissing(error)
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
        if (isLast && !isFolder) {
          await writeFile(at, '', { flag: 'wx' })
          break
        }
        await mkdir(at)
        made.push(at)
        parent = at
      }
      return { existing }
    } catch (error) {
      // Only what is still empty: something else may have used a folder already.
      for (const folderMade of made.toReversed()) await rmdir(folderMade).catch(leaveWhenUsed)
      throw failureOf(error, path)
    }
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
   * @param places - the items.
   * @returns what became of each, in their order; one that failed does not hold up the others.
   */
  async trash(places: readonly TreePlace[]): Promise<readonly TrashResult[]> {
    const results = new Map<TreePlace, TrashResult>()
    const allowed: { readonly place: TreePlace; readonly path: string }[] = []
    for (const place of places) {
      try {
        const { path } = await itemToChange(place)
        await this.refuseProtected(path)
        await lstat(path)
        allowed.push({ place, path })
      } catch (error) {
        results.set(place, { status: 'failed', code: failureOf(error, place.path).code })
      }
    }
    const receipts = await this.putInTrash(allowed.map(({ path }) => path))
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
        await this.restoreOne(receipt)
        results.push({ status: 'restored' })
      } catch (error) {
        results.push({ status: 'failed', code: failureOf(error, receipt).code })
      }
    }
    return results
  }

  private async restoreOne(receipt: TrashReceipt): Promise<void> {
    const item = this.trashed.get(receipt)
    if (item === undefined || !await isThere(item.path)) throw failure('file-change/trash-emptied', receipt)
    try {
      await putInPlace(item.path, item.original)
    } catch (error) {
      if (systemCodeOf(error) !== 'EXDEV') throw error
      await this.carry(item.path, item.original)
    }
    this.trashed.delete(receipt)
  }

  /** Move an item to another disk: a copy, put in place whole, and only then is the item itself taken away. */
  private async carry(from: string, to: string): Promise<void> {
    const staged = await this.stagingPlace(dirname(to))
    try {
      for await (const _ of copyItem(from, staged.path, new AbortController().signal)) { /* Nobody follows this one. */ }
      await putInPlace(staged.path, to)
    } finally {
      await staged.clear()
    }
    await rm(from, { recursive: true })
  }

  private async plan({ mode, source: sourcePlace, folder: folderPlace, name, onTaken }: TransferRequest): Promise<PlannedTransfer> {
    assertName(name)
    const source = await itemToChange(sourcePlace)
    const folder = await folderToChange(folderPlace)
    const info = await lstat(source.path)
    if (info.isDirectory() && isWithin(folder, source.path)) throw failure('file-change/into-itself', source.path)
    if (mode === 'move') await this.refuseProtected(source.path)
    return { source, info, folder, name, onTaken }
  }

  private async* move(planned: PlannedTransfer, signal: AbortSignal): AsyncGenerator<TransferFrame> {
    const { source, info, folder, name } = planned
    if (join(folder, name) === source.path) {
      yield { type: 'done', name }
      return
    }
    const isOnSameDisk = info.dev === (await stat(folder)).dev
    if (isOnSameDisk) {
      yield { type: 'done', ...await this.settle(planned, source.path) }
      return
    }
    yield* this.copy(planned, signal)
    await rm(source.path, { recursive: true }).catch((error: unknown) => { throw failure('file-change/source-left', source.path, error) })
  }

  private async* copy(planned: PlannedTransfer, signal: AbortSignal): AsyncGenerator<TransferFrame> {
    const staged = await this.stagingPlace(planned.folder)
    try {
      for await (const { done, total } of copyItem(planned.source.path, staged.path, signal)) yield { type: 'progress', done, total }
      signal.throwIfAborted()
      yield { type: 'done', ...await this.settle(planned, staged.path) }
    } finally {
      await staged.clear()
    }
  }

  /** Put what is ready where it was asked to go, by what was asked for a taken name. */
  private async settle(planned: PlannedTransfer, ready: string): Promise<Settled> {
    const { folder, name, onTaken } = planned
    if (onTaken.type === 'replace') return this.replace(planned, ready)
    if (onTaken.type === 'fail') {
      await putInPlace(ready, join(folder, name))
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

  private async replace({ source, folder, name }: PlannedTransfer, ready: string): Promise<Settled> {
    const target = join(folder, name)
    const occupant = await lstat(target).catch(absentWhenMissing)
    if (occupant === undefined) {
      await putInPlace(ready, target)
      return { name }
    }
    // The one in the way is the item itself, or holds it.
    if (isWithin(source.path, target)) throw failure('file-change/into-itself', source.path)
    await this.refuseProtected(target)
    const [replaced] = await this.putInTrash([target])
    if (replaced?.status !== 'trashed') throw failure(replaced?.code ?? 'file-change/failed', target)
    try {
      await putInPlace(ready, target)
    } catch (error) {
      await this.restoreOne(replaced.receipt)
      throw error
    }
    return { name, replaced: replaced.receipt }
  }

  private async putInTrash(paths: readonly string[]): Promise<readonly TrashResult[]> {
    if (paths.length === 0) return []
    const moved = await this.options.moveToTrash(paths).catch((error: unknown): readonly TrashedItem[] => {
      this.options.report(error)
      return []
    })
    return paths.map((original, index): TrashResult => {
      const item = moved[index]
      if (item === undefined || !('path' in item)) return { status: 'failed', code: item?.code ?? 'file-change/failed' }
      const receipt = randomUUID()
      this.trashed.set(receipt, { path: item.path, original })
      return { status: 'trashed', receipt }
    })
  }

  /** The item itself is asked about, not where it leads: a link to a folder that must stay can go. */
  private async refuseProtected(path: string): Promise<void> {
    for (const folder of this.options.protectedFolders) {
      const real = await realpath(folder).catch(absentWhenMissing)
      if (real !== undefined && isWithin(real, path)) throw failure('file-change/protected', path)
    }
  }

  /** A place in a folder for what is not whole yet, on its disk and out of the tree's sight. */
  private async stagingPlace(folder: string): Promise<{ readonly path: string; readonly clear: () => Promise<void> }> {
    const staging = join(folder, COPYING_FOLDER)
    await mkdir(staging, { recursive: true })
    const own = join(staging, randomUUID())
    return {
      path: own,
      clear: async () => {
        await rm(own, { recursive: true, force: true })
        // Another copy may still be in it; the last one takes it away.
        await rmdir(staging).catch(leaveWhenUsed)
      },
    }
  }
}
