/**
 * The Host's file changes as a tree tab asks for them: each comes back as the change that happened, or the code of why
 * it did not.
 * @module
 */
import type { RemoteResult, TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@openatelier/component-files/remote'
import type {
  CreateRequest, FileChangeErrorCode, FileChangeErrorDetails, FolderContents, MarkedPlace, PictureRequest, TransferRequest, TreePlace,
} from '../types.ts'
import type { Change } from './history.ts'

/** The Host's side, as the application's connection gives it. */
export type FileChangesRemote = TypertRemoteNamespaceMap['fileChanges']

/** Why something was not done: one of the Host's reasons, or that it could not be asked. */
export type ChangeFailure = FileChangeErrorCode | 'unreachable'

/** What one change came to. */
export type Outcome<Value> = { readonly ok: true; readonly value: Value } | NotDone

/** What was not done. */
export interface NotDone {
  readonly ok: false
  readonly code: ChangeFailure
  /** What has the name that was taken. */
  readonly occupant?: FileChangeErrorDetails['occupant']
  /** What came for it. */
  readonly source?: FileChangeErrorDetails['source']
  /** What happened all the same, and can be turned around. */
  readonly changes?: readonly Change[]
}

const CODE_PREFIX = 'file-change/'

function failed(error: unknown): NotDone {
  const code = String(remoteErrorOf(error)?.code)
  if (code.startsWith(CODE_PREFIX)) return { ok: false, code: code as FileChangeErrorCode }
  console.warn('files: the change could not be asked for', error)
  return { ok: false, code: 'unreachable' }
}

/** The folder an item is in. */
function folderOf({ root, path }: TreePlace): TreePlace {
  return { root, path: path.slice(0, Math.max(0, path.lastIndexOf('/'))) }
}

/** An item a transfer put somewhere. */
export interface Placed {
  readonly at: TreePlace
  /** What it replaced going to the trash, if anything, and then its own coming. */
  readonly changes: readonly Change[]
}

/** Asks the Host for changes. */
export class Disk {
  /** @param remoteNow - the Host's side; undefined while it is not there. */
  constructor(private readonly remoteNow: () => FileChangesRemote | undefined) {}

  /** Ask for one thing; whatever goes wrong comes back as why. */
  private async ask<Value>(call: (remote: FileChangesRemote) => Promise<RemoteResult<Value>>): Promise<Outcome<Value>> {
    const remote = this.remoteNow()
    if (remote === undefined) return { ok: false, code: 'unreachable' }
    try {
      const result = await call(remote)
      return result.ok ? result : failed(result.error)
    } catch (error) {
      return failed(error)
    }
  }

  /**
   * Make a file or a folder.
   * @param request - what, and where.
   * @returns the change, which is the first thing made on the way.
   */
  async create(request: CreateRequest): Promise<Outcome<Change>> {
    const result = await this.ask(remote => remote.create(request))
    if (!result.ok) return result
    const { root, path } = request.folder
    const made = request.path.split('/').slice(0, result.value.existing + 1)
    return { ok: true, value: { type: 'added', at: { root, path: [path, ...made].filter(part => part !== '').join('/') }, mark: result.value.mark, isNew: true } }
  }

  /**
   * Move or copy one item.
   * @param request - what, where to, and what to do when the name is taken.
   * @param signal - stops a copy.
   * @param progress - told how many of the files are copied.
   * @returns where it is, and the changes that brought it there.
   */
  async transfer(request: TransferRequest, signal: AbortSignal, progress: (done: number, total: number) => void): Promise<Outcome<Placed>> {
    const remote = this.remoteNow()
    if (remote === undefined) return { ok: false, code: 'unreachable' }
    const folder = request.folder.path === '' ? '' : `${request.folder.path}/`
    try {
      for await (const frame of remote.transfer(request, signal)) {
        if (frame.type === 'progress') {
          progress(frame.done, frame.total)
          continue
        }
        const at = { root: request.folder.root, path: `${folder}${frame.name}` }
        const replaced: Change[] = frame.replaced === undefined ? [] : [{ type: 'trashed', at, receipt: frame.replaced }]
        const { mark } = frame
        const { root, path } = request.source
        const placed: Change = request.mode === 'move' ? { type: 'moved', from: { root, path }, to: at, mark } : { type: 'added', at, mark }
        return { ok: true, value: { at, changes: [...replaced, placed] } }
      }
    } catch (error) {
      const { replaced, occupant, source } = (remoteErrorOf(error)?.details ?? {}) as Partial<FileChangeErrorDetails>
      const at = { root: request.folder.root, path: `${folder}${request.name}` }
      return {
        ...failed(error), ...occupant === undefined ? {} : { occupant }, ...source === undefined ? {} : { source },
        ...replaced === undefined ? {} : { changes: [{ type: 'trashed', at, receipt: replaced }] },
      }
    }
    return { ok: false, code: 'unreachable' }
  }

  /**
   * What is in a folder.
   * @param place - the folder.
   * @returns the names in it.
   */
  contents(place: TreePlace): Promise<Outcome<FolderContents>> {
    return this.ask(remote => remote.contents(place))
  }

  /**
   * Write a picture into a new file.
   * @param request - the picture, and where it goes.
   * @returns where it is, and the change that brought it there.
   */
  async writePicture(request: PictureRequest): Promise<Outcome<Placed>> {
    const result = await this.ask(remote => remote.writePicture(request))
    if (!result.ok) return result
    const { root, path } = request.folder
    const at = { root, path: path === '' ? result.value.name : `${path}/${result.value.name}` }
    return { ok: true, value: { at, changes: [{ type: 'added', at, mark: result.value.mark, isNew: true }] } }
  }

  /**
   * Put items on the computer's clipboard for other programs.
   * @param places - the items.
   * @returns whether they are there; without it they can still be pasted in this window.
   */
  async offer(places: readonly TreePlace[]): Promise<boolean> {
    return (await this.ask(remote => remote.offer(places))).ok
  }

  /**
   * Move items to the trash.
   * @param places - the items; one with a mark goes only while it is what the mark says.
   * @returns the change of each, in their order.
   */
  async trash(places: readonly MarkedPlace[]): Promise<readonly Outcome<Change>[]> {
    const result = await this.ask(remote => remote.trash(places))
    if (!result.ok) return places.map(() => result)
    return places.map(({ root, path }, index): Outcome<Change> => {
      const each = result.value[index]
      if (each?.status === 'trashed') return { ok: true, value: { type: 'trashed', at: { root, path }, receipt: each.receipt } }
      return { ok: false, code: each?.code ?? 'unreachable' }
    })
  }

  /**
   * Turn a change around.
   * @param change - what happened.
   * @returns what happened now, which turned around does the change again. An item that is no longer where the change left
   *   it, or is another by now, is left alone.
   */
  async turnAround(change: Change): Promise<Outcome<Change>> {
    switch (change.type) {
      case 'added': {
        const [trashed] = await this.trash([{ ...change.at, expected: change.mark }])
        if (trashed?.ok !== true) return trashed ?? { ok: false, code: 'unreachable' }
        const { value } = trashed
        return value.type === 'trashed' ? { ok: true, value: { ...value, isNew: change.isNew === true } } : trashed
      }
      case 'trashed': {
        const result = await this.ask(remote => remote.restore([change.receipt]))
        if (!result.ok) return result
        const [restored] = result.value
        if (restored?.status !== 'restored') return { ok: false, code: restored?.code ?? 'unreachable' }
        const { root, path } = folderOf(change.at)
        const at = { root, path: path === '' ? restored.name : `${path}/${restored.name}` }
        return { ok: true, value: { type: 'added', at, mark: restored.mark, isNew: change.isNew === true } }
      }
      case 'moved': {
        const { from, to, mark } = change
        const name = from.path.slice(from.path.lastIndexOf('/') + 1)
        const request: TransferRequest = { mode: 'move', source: { ...to, expected: mark }, folder: folderOf(from), name, onTaken: { type: 'fail' } }
        const back = await this.transfer(request, new AbortController().signal, () => {})
        const [moved] = back.ok ? back.value.changes : []
        if (moved !== undefined) return { ok: true, value: moved }
        return back.ok ? { ok: false, code: 'unreachable' } : back
      }
    }
  }
}
