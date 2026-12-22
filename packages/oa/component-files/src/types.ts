/**
 * What crosses between the file tree's browser half and its Host half, the `fileChanges` Remote.
 * @module @openatelier/component-files/types
 */
// Import the protocol so that the declaration at the end adds to its error map.
import type {} from '@deepseek-ai/dsh-typert-protocol'

/** One item of a tree: the tree's directory and the way down from it. */
export interface TreePlace {
  /** The absolute path of the directory the tree shows. */
  readonly root: string
  /** Names joined by `/`, without a leading one; empty is the directory itself. */
  readonly path: string
}

/**
 * Which item a change left, for undoing it to tell that item from another in its place. Only the Host reads it.
 */
export type ItemMark = string

/** An item to change, and which one it must still be. */
export interface MarkedPlace extends TreePlace {
  /** From the change being undone; another item, or one changed since, is left alone then. */
  readonly expected?: ItemMark
}

/** What to do when the name is taken where an item is put. */
export type OnTaken =
  /** Do nothing and say so, for the user to be asked. */
  | { readonly type: 'fail' }
  /** Put it beside: `name word.ext`, then `name word 2.ext`; `name 2.ext` without a word. */
  | { readonly type: 'keep-both'; readonly word?: string }
  /** Move what is there to the trash first. */
  | { readonly type: 'replace' }

/** Move or copy one item, with all that is in it. */
export interface TransferRequest {
  readonly mode: 'move' | 'copy'
  readonly source: MarkedPlace
  /** The folder it goes into; it may be in another tree. */
  readonly folder: TreePlace
  readonly name: string
  readonly onTaken: OnTaken
}

/** One frame of a transfer. */
export type TransferFrame =
  /** How many of the files and folders are copied; a move on one disk tells none. */
  | { readonly type: 'progress'; readonly done: number; readonly total: number }
  /** It is there. The last frame. */
  | {
    readonly type: 'done'
    /** What it is called there. */
    readonly name: string
    /** Which item it is there; for a copy, with what is in it. */
    readonly mark: ItemMark
    /** What it replaced, which is in the trash now. */
    readonly replaced?: TrashReceipt
  }

/** Make a file or a folder, and the folders on the way to it. */
export interface CreateRequest {
  /** The folder it goes into. */
  readonly folder: TreePlace
  /** Its name, or names joined by `/`. */
  readonly path: string
  readonly isFolder: boolean
}

/** What {@link CreateRequest} made. */
export interface CreatedEntry {
  /** How many names of the request, from its first, were there before; undoing takes away the one after them. */
  readonly existing: number
  /** The first thing made, with what is in it. */
  readonly mark: ItemMark
}

/** What a folder holds, for bringing it together with another. */
export interface FolderContents {
  /** In their order, without what the system writes into every folder. */
  readonly names: readonly string[]
  /** Of a folder with nothing in it: which one it is, so that it goes to the trash only while it stays empty. */
  readonly emptyMark?: ItemMark
}

/** Write a picture into a new file. */
export interface PictureRequest {
  /** The folder it goes into. */
  readonly folder: TreePlace
  /** Its name; a number is put behind it when that is taken. */
  readonly name: string
  /** The PNG, in base64. */
  readonly data: string
}

/** Where a new file is. */
export interface WrittenFile {
  readonly name: string
  readonly mark: ItemMark
}

/** An item in the trash, as the Host remembers it for as long as it runs. */
export type TrashReceipt = string

/** What became of one item on its way to the trash. */
export type TrashResult =
  | { readonly status: 'trashed'; readonly receipt: TrashReceipt }
  | { readonly status: 'failed'; readonly code: FileChangeErrorCode }

/** What became of one item on its way back from the trash. */
export type RestoreResult =
  /** `name` is how it is written on disk, which may be another spelling than that of what had its place. */
  | { readonly status: 'restored'; readonly name: string; readonly mark: ItemMark }
  | { readonly status: 'failed'; readonly code: FileChangeErrorCode }

/** How an item differs from the last commit; `ignored` ones are left out by a `.gitignore`, and `deleted` ones are gone from the disk. */
export type GitState = 'conflict' | 'modified' | 'renamed' | 'added' | 'untracked' | 'deleted' | 'ignored'

/** An item's path below the followed directory, and its state; a folder's counts for all that is in it. */
export type GitEntry = readonly [path: string, state: GitState]

/** One frame of a directory's Git states. */
export type GitFrame =
  /** The directory is in no repository, or the computer has no Git. */
  | { readonly type: 'none' }
  /** All of them, in place of whatever was told before. */
  | {
    readonly type: 'all'
    readonly entries: readonly GitEntry[]
    /** There are more than anybody can look through; these are the first. */
    readonly isCut: boolean
  }
  /** What is known now of some paths and all below them, in place of what was told of those before. */
  | { readonly type: 'some'; readonly paths: readonly string[]; readonly entries: readonly GitEntry[] }

/** What an item is. */
export interface ItemFacts {
  /** What it is itself; a link is a link whatever it leads to. */
  readonly kind: 'file' | 'folder' | 'link' | 'other'
  /** In bytes; a folder has none of its own. */
  readonly size?: number
  readonly modifiedMs: number
  readonly createdMs: number
  /** Where a link leads, as it is written in it. */
  readonly target?: string
  /** Nothing is where the link leads. */
  readonly isBroken?: true
  readonly isReadOnly?: true
}

/** How much is in a folder, so far or in all. */
export interface FolderSize {
  readonly files: number
  readonly bytes: number
  /** All of it is counted. The last frame. */
  readonly isDone: boolean
}

/** Why the Host did not do what was asked. */
export type FileChangeErrorCode =
  /** The item, or the folder it is in, is not there. */
  | 'file-change/not-found'
  | 'file-change/not-a-folder'
  /** The system does not let the application read or change it. */
  | 'file-change/no-permission'
  /** Something of that name is there already. */
  | 'file-change/name-taken'
  /** Empty, `.`, `..`, too long, or with a character names cannot have. */
  | 'file-change/invalid-name'
  /** The way leads out of the tree's directory. */
  | 'file-change/outside'
  /** A folder cannot go into itself, or take the place of one it is in. */
  | 'file-change/into-itself'
  /** The tree's directory itself, or one that holds the home folder or the application's own data. */
  | 'file-change/protected'
  /** Neither a file, a folder nor a link, so it cannot be copied. */
  | 'file-change/unsupported'
  /** This computer's clipboard takes no files from the application. */
  | 'file-change/clipboard-unavailable'
  | 'file-change/disk-full'
  /** This computer has no trash the application can use. */
  | 'file-change/trash-unavailable'
  /** The item is no longer in the trash, or was put there before the application started. */
  | 'file-change/trash-emptied'
  /** It is not the item the change left, or something in it was changed after. */
  | 'file-change/changed-since'
  /** It is on the other disk now, and could not all be taken away from here. */
  | 'file-change/source-left'
  /** Anything else; the Host's log has it. */
  | 'file-change/failed'

/** A folder, or anything else; a link to a folder is no folder. */
export type ItemKind = 'folder' | 'other'

/** What a failure is about. */
export interface FileChangeErrorDetails {
  readonly path: string
  /** What has the name, for `file-change/name-taken` of a transfer: two folders can be brought together. */
  readonly occupant?: ItemKind
  /** What came for the name, for the same failure; the browser is not always told of what it pastes. */
  readonly source?: ItemKind
  /** What a transfer moved to the trash to replace, when it could neither do that nor put it back. */
  readonly replaced?: TrashReceipt
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap extends Record<FileChangeErrorCode, FileChangeErrorDetails> {}
}
