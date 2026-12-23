/**
 * The files of the host as the picker asks for them. Listing is `workspaceFiles`', changing `fileChanges`', and what is
 * beside the listing the picker's own Host half.
 * @module
 */
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import { directoryPlace } from '@deepseek-ai/dsh-session/directory-place'
import type { RemoteResult, TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@openatelier/component-files/remote'
import type { FileChangeErrorCode, OnTaken, TreePlace } from '@openatelier/component-files/types'
import type {} from '@openatelier/file-picker/remote'
import type { PickedFile } from '../../contract.ts'
import type { FileTarget, Places, Suggestion, TaggedItems } from '../../types.ts'
import { entryIn, type PickerEntry } from './entries.ts'
import { folderOf, nameOf } from './paths.ts'

/** The Host's side, as the application's connection gives it. */
export interface PickerRemotes {
  readonly workspaceFiles: Pick<TypertRemoteNamespaceMap['workspaceFiles'], 'list' | 'readBytes'>
  readonly fileChanges: Pick<TypertRemoteNamespaceMap['fileChanges'], 'create' | 'transfer' | 'trash'>
  readonly filePlaces: TypertRemoteNamespaceMap['filePlaces']
  /** Show an item in the computer's file manager. */
  readonly reveal: (path: string) => Promise<void>
}

/** Why a folder cannot be listed. */
export type ListFailure = 'not-found' | 'no-permission' | 'unreachable' | 'failed'
/** Why a change was not made. */
export type ChangeFailure = 'taken' | 'not-found' | 'no-permission' | 'not-allowed' | 'unavailable' | 'failed'

/** What a change came to: the path of the item now, or why it was not made. */
export type ChangeOutcome = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: ChangeFailure }

/** Move or copy an item. */
export interface PlaceRequest {
  readonly mode: 'move' | 'copy'
  readonly source: string
  readonly folder: string
  readonly name: string
  readonly onTaken: OnTaken
}

/** The picker orders what it has listed itself; this only says which page comes first. */
const LISTING_ORDER: WorkspaceDirectoryOrder = { by: 'name', isReversed: false, directoriesFirst: true, letterCase: 'mixed' }
const CHANGE_PREFIX = 'file-change/'
const CHANGE_FAILURES: Partial<Record<FileChangeErrorCode, ChangeFailure>> = {
  'file-change/name-taken': 'taken', 'file-change/not-found': 'not-found', 'file-change/no-permission': 'no-permission',
  'file-change/into-itself': 'not-allowed', 'file-change/protected': 'not-allowed', 'file-change/invalid-name': 'not-allowed',
  'file-change/trash-unavailable': 'unavailable',
}

function valueOf<Value>(result: RemoteResult<Value>): Value {
  if (!result.ok) throw result.error
  return result.value
}

function changeFailureOf(error: unknown): ChangeFailure {
  const code = String(remoteErrorOf(error)?.code)
  if (code.startsWith(CHANGE_PREFIX)) return CHANGE_FAILURES[code as FileChangeErrorCode] ?? 'failed'
  console.warn('file picker: a change could not be asked for', error)
  return 'unavailable'
}

/**
 * Why a listing ended early.
 * @param error - what it threw.
 * @returns the reason.
 */
export function listFailureOf(error: unknown): ListFailure {
  switch (remoteErrorOf(error)?.code) {
    case 'workspace-file/not-found':
    case 'workspace-file/not-directory': return 'not-found'
    case 'workspace-file/no-permission': return 'no-permission'
    case undefined: return 'unreachable'
    default: return 'failed'
  }
}

function placeOf(path: string): TreePlace {
  const folder = folderOf(path)
  // A disk is in nothing; the Host refuses to change it.
  return folder === undefined ? { root: path, path: '' } : { root: folder, path: nameOf(path) }
}

/** The files of one host. */
export class HostFiles {
  /** @param remotes - the Host's side. */
  constructor(private readonly remotes: PickerRemotes) {}

  /**
   * List a folder.
   * @param folder - its absolute path.
   * @param signal - ends the listing.
   * @returns the items, a page at a time.
   * @throws what {@link listFailureOf} reads.
   */
  async* list(folder: string, signal: AbortSignal): AsyncGenerator<readonly PickerEntry[]> {
    for await (const page of this.remotes.workspaceFiles.list(directoryPlace(folder), folder, LISTING_ORDER, signal)) {
      yield page.entries.map(entry => entryIn(folder, entry))
    }
  }

  /** @returns the folders beside the listing. */
  async places(): Promise<Places> {
    return valueOf(await this.remotes.filePlaces.places())
  }

  /** @param tag - a Finder tag. @returns the items that have it. */
  async tagged(tag: string): Promise<TaggedItems> {
    return valueOf(await this.remotes.filePlaces.tagged(tag))
  }

  /** @param typed - what was typed. @returns folders with names like it. */
  async suggest(typed: string): Promise<readonly Suggestion[]> {
    return valueOf(await this.remotes.filePlaces.suggest(typed))
  }

  /** @param paths - items. @returns those the application may not read. */
  async unreadable(paths: readonly string[]): Promise<readonly string[]> {
    return valueOf(await this.remotes.filePlaces.unreadable(paths))
  }

  /** @param path - a file that was picked. @returns it, to be read by whoever asked for it. */
  picked(path: string): PickedFile {
    return { path, size: async () => (await this.targetOf(path)).size, read: () => this.read(path) }
  }

  private async targetOf(path: string): Promise<FileTarget> {
    return valueOf(await this.remotes.filePlaces.fileTarget(path))
  }

  private async read(picked: string): Promise<Blob> {
    const { path } = await this.targetOf(picked)
    const parts: Uint8Array<ArrayBuffer>[] = []
    let offset = 0
    for (;;) {
      const part = valueOf(await this.remotes.workspaceFiles.readBytes(directoryPlace(folderOf(path) ?? path), path, { range: { offset } }))
      parts.push(new Uint8Array(part.data))
      if (part.eof) return new Blob(parts)
      offset += part.data.length
    }
  }

  /**
   * Make an empty file or a folder.
   * @param folder - where.
   * @param name - its name.
   * @param isFolder - which of the two.
   * @returns what came of it.
   */
  async create(folder: string, name: string, isFolder: boolean): Promise<ChangeOutcome> {
    return this.change(async () => {
      const made = valueOf(await this.remotes.fileChanges.create({ folder: { root: folder, path: '' }, path: name, isFolder }))
      if (made.existing > 0) return { ok: false, reason: 'taken' }
      return { ok: true, path: entryIn(folder, { name, type: 'other' }).path }
    })
  }

  /**
   * Move or copy an item.
   * @param request - what, where to, and what to do when the name is taken.
   * @param signal - stops a copy, which leaves nothing behind.
   * @returns what came of it.
   */
  async place({ mode, source, folder, name, onTaken }: PlaceRequest, signal: AbortSignal): Promise<ChangeOutcome> {
    return this.change(async () => {
      const request = { mode, source: placeOf(source), folder: { root: folder, path: '' }, name, onTaken }
      for await (const frame of this.remotes.fileChanges.transfer(request, signal)) {
        if (frame.type === 'done') return { ok: true, path: entryIn(folder, { name: frame.name, type: 'other' }).path }
      }
      return { ok: false, reason: 'failed' }
    })
  }

  /** @param path - an item to move to the trash. @returns what came of it. */
  async trash(path: string): Promise<ChangeOutcome> {
    return this.change(async () => {
      const [result] = valueOf(await this.remotes.fileChanges.trash([placeOf(path)]))
      if (result?.status === 'failed') return { ok: false, reason: CHANGE_FAILURES[result.code] ?? 'failed' }
      return { ok: true, path }
    })
  }

  /** @param path - an item to show in the computer's file manager. @returns what came of it. */
  async reveal(path: string): Promise<ChangeOutcome> {
    return this.change(async () => {
      await this.remotes.reveal(path)
      return { ok: true, path }
    })
  }

  private async change(make: () => Promise<ChangeOutcome>): Promise<ChangeOutcome> {
    try {
      return await make()
    } catch (error) {
      return { ok: false, reason: changeFailureOf(error) }
    }
  }
}
