/**
 * The Host half of the file tree tab: `ctx.fileChanges`, the changes a tree makes on disk, and `ctx.fileFacts`, what it
 * tells of files (see `file-facts.ts`). The browser half registers the tab (see `client/`).
 *
 * Reading stays with DSH's `workspaceFiles`, whose reach is that of a Session. Changing is a service of its own, so that
 * it never widens with what may be read: no endpoint of it is named among those a shared Session's viewer may call, and
 * what is not named there is refused to everyone but the owner.
 * @module @openatelier/component-files
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { noClipboard, systemClipboard, type PutOnClipboard } from './host/clipboard.ts'
import { FileFactsService } from './file-facts.ts'
import { FileChanges } from './host/file-changes.ts'
import { createRequest, offerRequest, pictureRequest, placeRequest, requestIn, restoreRequest, transferRequest, trashRequest } from './host/requests.ts'
import { isTestRun } from './host/test-run.ts'
import { folderTrash, noTrash, systemTrash, type MoveToTrash } from './host/trash.ts'
import type {
  CreatedEntry, CreateRequest, FolderContents, MarkedPlace, PictureRequest, RestoreResult, TransferFrame, TransferRequest, TrashReceipt,
  TrashResult, TreePlace, WrittenFile,
} from './types.ts'

export type * from './types.ts'
export type { FileFactsService } from './file-facts.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** What file trees change on disk, provided by `@openatelier/component-files`. */
    fileChanges: FileChangesService
  }
}

/** Settings of the file tree's Host half. */
export interface Config {
  /**
   * A folder that stands for the computer's trash, on the same disk as the files; the real trash without it. Every
   * suite that starts the application gives one, so that no test puts anything in the user's trash.
   */
  trashFolder?: string
  /**
   * The name of a clipboard that stands for the computer's, which only who knows the name reads. Every suite that copies
   * files gives one, so that no test puts anything on the user's clipboard.
   */
  clipboardName?: string
}

/** Folders of the application itself, by the variables that name them. */
const OWN_FOLDER_VARIABLES = ['OA_DATA_ROOT', 'DSH_HOME'] as const
/** Folders of the user's home that the system and every program rely on; what is in them can still be changed. */
const HOME_FOLDERS_KEPT = ['Library', '.ssh', '.dsh'] as const
const APPLICATION_BUNDLE = /^.*?\.app(?=\/)/u

/** What stays where it is, whatever a tree asks for. */
function protectedFolders(): readonly string[] {
  const home = homedir()
  return [
    home, ...HOME_FOLDERS_KEPT.map(name => join(home, name)), ...OWN_FOLDER_VARIABLES.flatMap(name => process.env[name] ?? []),
    APPLICATION_BUNDLE.exec(process.execPath)?.[0] ?? process.execPath,
  ]
}

/** The user's trash is never a test's to use: a suite that gave no folder for it gets none. */
function trashFor({ trashFolder }: Config, report: (error: unknown) => void): MoveToTrash {
  if (trashFolder !== undefined) return folderTrash(trashFolder)
  return isTestRun(process.env) ? noTrash : systemTrash(process.platform, report)
}

/** The user's clipboard is as little a test's as the trash. */
function clipboardFor({ clipboardName }: Config): PutOnClipboard {
  if (clipboardName !== undefined) return systemClipboard(process.platform, clipboardName)
  return isTestRun(process.env) ? noClipboard : systemClipboard(process.platform)
}

/** The changes as the browser calls them. */
export default class FileChangesService extends TypertRemoteService {
  static Config: z<Config> = z.object({ trashFolder: z.string(), clipboardName: z.string() })

  private readonly changes: FileChanges

  /**
   * @param ctx - Host plugin context.
   * @param config - what stands for the trash, if anything.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'fileChanges')
    ctx.plugin(FileFactsService)
    const report = (error: unknown): void => { console.error('files: the trash could not be used', error) }
    this.changes = new FileChanges({
      moveToTrash: trashFor(config, report), putOnClipboard: clipboardFor(config), protectedFolders: protectedFolders(), report,
    })
  }

  /**
   * Make an empty file or a folder, and the folders on the way to it. An item that is there stays as it is.
   * @param request - what, and where.
   * @returns how much of the way was there.
   */
  @Remote
  async create(request: CreateRequest): Promise<CreatedEntry> {
    return this.changes.create(requestIn(createRequest, request))
  }

  /**
   * What is in a folder, for bringing two folders together.
   * @param place - the folder.
   * @returns the names in it.
   */
  @Remote
  async contents(place: TreePlace): Promise<FolderContents> {
    return this.changes.contents(requestIn(placeRequest, place))
  }

  /**
   * Write a picture into a new file; nothing is written over.
   * @param request - the picture, and where it goes.
   * @returns what the file is called.
   */
  @Remote
  async writePicture(request: PictureRequest): Promise<WrittenFile> {
    return this.changes.writePicture(requestIn(pictureRequest, request))
  }

  /**
   * Put items on the computer's clipboard, for other programs to paste.
   * @param places - the items.
   */
  @Remote
  async offer(places: readonly TreePlace[]): Promise<void> {
    await this.changes.offer(requestIn(offerRequest, places))
  }

  /**
   * Move or copy one item, with all that is in it.
   * @param request - what, where to, and what to do when the name is taken.
   * @param signal - stops a copy, which leaves nothing behind.
   * @returns how far a copy is, and at last what the item is called there.
   */
  @Remote({ mode: 'stream' })
  transfer(request: TransferRequest, signal: AbortSignal): AsyncIterable<TransferFrame> {
    return this.changes.transfer(requestIn(transferRequest, request), signal)
  }

  /**
   * Move items to the trash.
   * @param places - the items; one with a mark goes only while it is what the mark says.
   * @returns a receipt or a reason for each, in their order.
   */
  @Remote
  async trash(places: readonly MarkedPlace[]): Promise<readonly TrashResult[]> {
    return this.changes.trash(requestIn(trashRequest, places))
  }

  /**
   * Put items back from the trash to where they were.
   * @param receipts - what {@link trash} or {@link transfer} gave for them since the application started.
   * @returns what became of each, in their order.
   */
  @Remote
  async restore(receipts: readonly TrashReceipt[]): Promise<readonly RestoreResult[]> {
    return this.changes.restore(requestIn(restoreRequest, receipts))
  }
}
