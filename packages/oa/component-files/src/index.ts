/**
 * The Host half of the file tree tab: `ctx.fileChanges`, the changes a tree makes on disk. The browser half registers
 * the tab (see `client/`).
 *
 * Reading stays with DSH's `workspaceFiles`, whose reach is that of a Session. Changing is a service of its own, so that
 * it never widens with what may be read: no endpoint of it is named among those a shared Session's viewer may call, and
 * what is not named there is refused to everyone but the owner.
 * @module @openatelier/component-files
 */
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { FileChanges } from './host/file-changes.ts'
import { folderTrash, systemTrash } from './host/trash.ts'
import type {
  CreatedEntry, CreateRequest, RestoreResult, TransferFrame, TransferRequest, TrashReceipt, TrashResult, TreePlace,
} from './types.ts'

export type * from './types.ts'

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
}

/** Folders of the application itself, by the variables that name them. */
const OWN_FOLDER_VARIABLES = ['OA_DATA_ROOT', 'DSH_HOME'] as const

/** The changes as the browser calls them. */
export default class FileChangesService extends TypertRemoteService {
  static Config: z<Config> = z.object({ trashFolder: z.string() })

  private readonly changes: FileChanges

  /**
   * @param ctx - Host plugin context.
   * @param config - what stands for the trash, if anything.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'fileChanges')
    const ownFolders = OWN_FOLDER_VARIABLES.flatMap(name => process.env[name] ?? [])
    this.changes = new FileChanges({
      moveToTrash: config.trashFolder === undefined ? systemTrash(process.platform) : folderTrash(config.trashFolder),
      protectedFolders: [homedir(), ...ownFolders],
      report: (error) => { console.error('files: the trash could not be used', error) },
    })
  }

  /**
   * Make an empty file or a folder, and the folders on the way to it. An item that is there stays as it is.
   * @param request - what, and where.
   * @returns how much of the way was there.
   */
  @Remote
  create(request: CreateRequest): Promise<CreatedEntry> {
    return this.changes.create(request)
  }

  /**
   * Move or copy one item, with all that is in it.
   * @param request - what, where to, and what to do when the name is taken.
   * @param signal - stops a copy, which leaves nothing behind.
   * @returns how far a copy is, and at last what the item is called there.
   */
  @Remote({ mode: 'stream' })
  transfer(request: TransferRequest, signal: AbortSignal): AsyncIterable<TransferFrame> {
    return this.changes.transfer(request, signal)
  }

  /**
   * Move items to the trash.
   * @param places - the items.
   * @returns a receipt or a reason for each, in their order.
   */
  @Remote
  trash(places: readonly TreePlace[]): Promise<readonly TrashResult[]> {
    return this.changes.trash(places)
  }

  /**
   * Put items back from the trash to where they were.
   * @param receipts - what {@link trash} or {@link transfer} gave for them since the application started.
   * @returns what became of each, in their order.
   */
  @Remote
  restore(receipts: readonly TrashReceipt[]): Promise<readonly RestoreResult[]> {
    return this.changes.restore(receipts)
  }
}
