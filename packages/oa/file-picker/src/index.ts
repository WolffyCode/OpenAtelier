/**
 * The Host half of the file picker: `ctx.filePlaces`, what it is told of the computer besides listings. Listing and reading
 * stay with `workspaceFiles`, changing with `fileChanges`. Its endpoints name no Session, so they are the owner's alone: a
 * shared Session's viewer reaches only what is named for viewers.
 * @module @openatelier/file-picker
 */
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { runMacScript } from '@openatelier/component-files/host/mac-script'
import { z } from 'zod'
import { fileTargetOf } from './host/file-target.ts'
import { readFinderSidebar } from './host/finder-sidebar.ts'
import { placesOf } from './host/places.ts'
import { FolderFinder } from './host/suggest.ts'
import { askSpotlight, taggedItems } from './host/tagged.ts'
import type { FileTarget, Places, Suggestion, TaggedItems } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** What the file picker is told of the computer, provided by `@openatelier/file-picker`. */
    filePlaces: FilePlacesService
  }
}

/** How many paths one question may name: more than any window shows. */
const PATHS_AT_ONCE = 1000
const words = z.string().max(1000)
const absolutePath = z.string().refine(path => isAbsolute(path) && !path.includes('\0'))
const paths = z.array(absolutePath).max(PATHS_AT_ONCE)

function requestIn<Request>(form: z.ZodType<Request>, request: unknown): Request {
  const read = form.safeParse(request)
  if (!read.success) throw new RemoteError('gateway/bad-request', `file places: ${z.prettifyError(read.error)}`, {})
  return read.data
}

/** The places as the browser asks for them. */
export default class FilePlacesService extends TypertRemoteService {
  private readonly finder = new FolderFinder(homedir())

  /** @param ctx - Host plugin context. */
  constructor(ctx: Context) {
    super(ctx, 'filePlaces')
    ctx.effect(() => () => { this.finder.dispose() }, 'file-picker: folder names')
  }

  /**
   * The folders to offer beside a listing.
   * @returns favorites, disks, tags and where the usual folders are.
   */
  @Remote
  async places(): Promise<Places> {
    return placesOf({ platform: process.platform, home: homedir(), readSidebar: () => readFinderSidebar(runMacScript) })
  }

  /**
   * The items with a Finder tag.
   * @param tag - its name.
   * @returns the first of them, folders before files.
   * @throws RemoteError `file-places/tags-unavailable`: only a Mac has tags, and its index may not answer.
   */
  @Remote
  async tagged(tag: string): Promise<TaggedItems> {
    const name = requestIn(words, tag)
    if (process.platform !== 'darwin') throw new RemoteError('file-places/tags-unavailable', 'this computer has no Finder tags', { tag: name })
    try {
      return await taggedItems(name, askSpotlight)
    } catch (cause) {
      throw new RemoteError('file-places/tags-unavailable', 'Spotlight did not answer', { tag: name }, { cause })
    }
  }

  /**
   * Folders in the home folder whose names are like what was typed.
   * @param typed - what was typed.
   * @returns the best first.
   */
  @Remote
  async suggest(typed: string): Promise<readonly Suggestion[]> {
    return this.finder.find(requestIn(words, typed))
  }

  /**
   * Which items the application may not read.
   * @param items - absolute paths, those a window shows.
   * @returns the ones among them that are there and closed to it.
   */
  @Remote
  async unreadable(items: readonly string[]): Promise<readonly string[]> {
    const asked = requestIn(paths, items)
    const isClosed = await Promise.all(asked.map(path => access(path, constants.R_OK).then(() => false, refusesReading)))
    return asked.filter((_path, index) => isClosed[index])
  }

  /**
   * The file a picked path leads to, for reading it.
   * @param picked - an absolute path.
   * @returns the file's own path and its size.
   * @throws RemoteError `file-places/no-file`: there is no file, or the application may not read it.
   */
  @Remote
  async fileTarget(picked: string): Promise<FileTarget> {
    const path = requestIn(absolutePath, picked)
    const target = await fileTargetOf(path).catch((cause: unknown) => {
      throw new RemoteError('file-places/no-file', `"${path}" cannot be read`, { path }, { cause })
    })
    if (target === undefined) throw new RemoteError('file-places/no-file', `"${path}" is no file`, { path })
    return target
  }
}

function refusesReading(error: NodeJS.ErrnoException): boolean {
  return error.code === 'EACCES' || error.code === 'EPERM'
}
