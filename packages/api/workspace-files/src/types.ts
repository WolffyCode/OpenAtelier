/**
 * Wire types of the `workspaceFiles` Remote namespace. Types only: generated
 * Remote clients consume this module without Host runtime code.
 *
 * Two path vocabularies leave here, and each method uses exactly one:
 *
 * - `read`, `readBytes`, `stat`, and `changes` name a file by its absolute path in the
 *   filesystem's execution world, because their consumer is the Client
 *   resource system, whose `dsh-resource://file/session/<id>/<path>` address carries that
 *   same path.
 * - `list` speaks workspace paths — the same syntax its `path` argument accepts —
 *   because its consumer is a tree rooted at the workspace root.
 * - `search` reports `/`-joined workspace-relative paths, and its query and
 *   exclusions use the same relative syntax, because its consumer is the same
 *   workspace tree.
 *
 * @module @deepseek-ai/dsh-api-workspace-files/types
 */

// Import the protocol module so the declaration at the end of this file
// augments its error map rather than defining an unrelated ambient module.
import type {} from '@deepseek-ai/dsh-typert-protocol'

/** Identity and freshness of one workspace file, without its content. */
export interface WorkspaceFileStat {
  /**
   * Absolute path of the file in the filesystem's execution world, symlinks
   * resolved: `/`-separated on POSIX, drive-rooted with the platform separator
   * on Windows. What a `dsh-resource://file/absolute/…` address carries, and
   * what a `dsh-resource://file/session/<sessionId>/…` address's
   * workspace-relative path resolves to against that Session's root.
   */
  readonly absolutePath: string
  /** Opaque freshness token at the time of the stat; never parsed. */
  readonly version: string
  /** Byte size of the complete file, when the backend reports it. */
  readonly bytes?: number
}

/**
 * The line window one `read` returns. Lines are 1-based and end at `\n`; a
 * final `\n` terminates the last line rather than starting an empty one.
 */
export interface WorkspaceFileRange {
  /** First line of the page. Defaults to 1. */
  readonly offset?: number
  /** Largest number of lines on the page. Defaults to, and may not exceed, the configured `maxLines`. */
  readonly limit?: number
}

/** One page of a workspace text file as a Client reads it. */
export interface WorkspaceFileText extends WorkspaceFileStat {
  /** First line of the page, as requested. */
  readonly offset: number
  /**
   * The page's lines joined by `\n`, without a terminator after the last one.
   * Empty for a page past the file's last line and for a page holding one
   * empty line; `lines` tells them apart.
   */
  readonly text: string
  /** How many lines the page holds; `0` when `offset` lies past the file's last line. */
  readonly lines: number
  /** Whether the page includes the file's last line. */
  readonly eof: boolean
}

/** The byte window one `readBytes` returns. Offsets are 0-based. */
export interface WorkspaceByteRange {
  /** First byte of the window. Defaults to 0. */
  readonly offset?: number
  /** Largest number of bytes in the window. Defaults to, and may not exceed, the configured `maxBytes`. */
  readonly length?: number
}

/** Target resolution and optional byte range for one binary file read. */
export interface WorkspaceByteReadOptions {
  /** Byte window; omit to read the complete file under the configured `maxFileBytes` cap. */
  readonly range?: WorkspaceByteRange
  /** Base file, absolute or workspace-relative; resolve the relative target from its directory. */
  readonly baseFile?: string
}

/**
 * One byte window of a workspace file as a Client reads it: raw bytes, no text
 * decoding and no binary rejection. `bytes` is the complete file's size.
 */
export interface WorkspaceFileBytes<Data extends Uint8Array = Uint8Array> extends WorkspaceFileStat {
  /** First byte of the window, as requested. */
  readonly offset: number
  /** Native file bytes; empty at or past EOF. */
  readonly data: Data
  /** Whether the window includes the file's last byte. */
  readonly eof: boolean
}

/** One direct child of a listed workspace directory. */
export interface WorkspaceDirectoryEntry {
  /** Basename inside the listed directory. */
  readonly name: string
  /**
   * What the child resolves to. A symlink reports the type of its destination,
   * and `other` covers everything that is neither a regular file nor a
   * directory; `read` still refuses a symlink, so `file` here is a listing fact,
   * not a promise that the content is readable.
   */
  readonly type: 'file' | 'directory' | 'other'
  /** Byte size, present only for a regular file whose backend reports it. */
  readonly size?: number
  /** When the entry last changed, in milliseconds since the epoch, when the backend reports it. */
  readonly modifiedMs?: number
  /** Present when the entry is a symbolic link the backend can tell as one. */
  readonly link?: {
    /** The path the link holds, as written. */
    readonly target: string
    /** The link leads to a directory that contains it, so following it never ends. */
    readonly isLoop?: true
  }
  /** Present when the Host may not change the entry. */
  readonly isReadOnly?: true
  /** For a directory whose only child is a directory: the name of that child, of its only child, and so on. */
  readonly onlyDirectories?: readonly string[]
}

/** The order a listing's pages come in; `order.ts` compares by it. */
export interface WorkspaceDirectoryOrder {
  /** What entries are ordered by; `type` is the extension, and `modified` puts the newest first. */
  readonly by: 'name' | 'type' | 'modified'
  readonly isReversed: boolean
  readonly directoriesFirst: boolean
  /** Whether names in upper and lower case are ordered together, or those that begin with one of them first. */
  readonly letterCase: 'mixed' | 'upper' | 'lower'
}

/** One page of the direct children of a workspace directory. */
export interface WorkspaceDirectoryPage {
  /**
   * The listed directory as a workspace path, relative to the workspace root
   * and empty for the root itself: the resolved directory when it is inside the
   * root, and its child names below the root when a link on its path resolves outside. A child's
   * path is this value joined with {@link WorkspaceDirectoryEntry.name} by `/`.
   */
  readonly path: string
  /** The page's children, in the order asked for. */
  readonly entries: readonly WorkspaceDirectoryEntry[]
  /** How many children the directory had when its names were read. */
  readonly total: number
  /** No page follows. */
  readonly isLast: boolean
  /** The directory's version just before its names were read; the one a watch begins with tells whether it changed since. */
  readonly version: string
}

/** Which files of the workspace a search looks through. */
export interface WorkspaceFileFilters {
  /**
   * What to leave out, on top of version-control data, `.DS_Store` and `Thumbs.db`, which no search looks into. A value without `/`
   * excludes that name at any depth; a value with `/` excludes the exact path rooted at the workspace, and one that begins
   * with it a name right in the workspace. `*` stands for any characters but `/`, `**` between slashes for any folders, and
   * every other character for itself.
   */
  readonly excludedPaths: readonly string[]
  /** Whether hidden files and directories are searched. */
  readonly includeHidden: boolean
  /**
   * Whether native rg ignore rules apply, including repository detection,
   * nested and parent `.gitignore`, `.git/info/exclude`, global Git excludes
   * and `.ignore`. The service does not read `core.ignorecase`; false passes
   * `--no-ignore`.
   */
  readonly respectGitignore: boolean
}

/** One workspace-wide search by entry name or workspace-relative path. */
export interface WorkspaceFileSearchRequest extends WorkspaceFileFilters {
  /**
   * Case-insensitive substring to find. Surrounding whitespace is trimmed, and
   * an empty result is refused. Without `/` it matches entry names; with `/` it
   * matches `/`-joined workspace-relative paths.
   */
  readonly query: string
  /**
   * Find files by their names: the query is split at its spaces, and every piece is found as a run of characters, as the
   * pinyin first letters of Chinese, or by the humps of a name, `fpm` for `FilePickerMenu`. Each match then says what of
   * its name matched. Without it the whole query is one run of characters, and every match is as good as another.
   */
  readonly isByName?: true
  /**
   * The order of the tree the matches are drawn as. Of many matches those next to the best one in that tree then come
   * first, or without `isByName` those at its top, so that the rows a reader sees at first stay as they are.
   */
  readonly order?: WorkspaceDirectoryOrder
  /**
   * Search only a listing begun after this call. For a caller that just changed some of the files, or whose reader asked
   * for the present state.
   */
  readonly isListedAnew?: boolean
}

/** One entry a workspace search found. */
export interface WorkspaceFileSearchMatch {
  /** `/`-joined path relative to the workspace root, never empty. */
  readonly path: string
  /** What the entry resolves to, as {@link WorkspaceDirectoryEntry.type} reports it. */
  readonly type: WorkspaceDirectoryEntry['type']
  /** What of its name matched, `[start, end)` in UTF-16 units, from left to right; only for a search with `isByName`. */
  readonly ranges?: readonly (readonly [number, number])[]
}

/**
 * One page of what a workspace search found. While files are still being listed, the matches among those listed so far
 * come as they are found. All pages together hold every match, or when more matched than the result cap, the best of them.
 */
export interface WorkspaceFileSearchFrame {
  /** Matching files and inferred ancestor directories that no earlier page has, in no particular order. */
  readonly matches: readonly WorkspaceFileSearchMatch[]
  /**
   * The match that fits the query best of all found so far, then the least deep, then the first by path; absent while
   * nothing matched. Its own entry may be on a later page.
   */
  readonly best?: string
  /** How many matched so far, those over the result cap included. */
  readonly total: number
  /** How many files are listed so far. */
  readonly listed: number
  /** Which listing was searched; a later one has a higher number. */
  readonly revision: number
  /** The matches of earlier pages are not the best ones after all: this page and those after it replace them. */
  readonly startsOver?: true
  /** No page follows. */
  readonly isLast: boolean
  /** More matched than the result cap. */
  readonly truncated: boolean
  /** The workspace has more files than the file cap, and only {@link listed} of them were searched. */
  readonly isCut: boolean
  /** Some of the workspace could not be read. */
  readonly incomplete: boolean
}

/** One whole listing of the workspace's files, kept for searches; another follows when files came or went. */
export interface WorkspaceFileListingFrame {
  /** Tells this listing from others, as {@link WorkspaceFileSearchFrame.revision} does. */
  readonly revision: number
  readonly listed: number
  /** The workspace has more files than were listed. A search that leaves out more needs a listing of its own. */
  readonly isCut: boolean
}

/**
 * Current target metadata after a filesystem invalidation. File consumers may
 * ignore an already known version; directory consumers relist on every frame
 * because a child's metadata can change without changing the directory version.
 */
export type WorkspaceFileChange =
  | {
    /** Absolute target path, in the same form as {@link WorkspaceFileStat.absolutePath}. */
    readonly absolutePath: string
    /** Opaque freshness token from the current stat; never parsed. */
    readonly version: string
  }
  | {
    /** Absolute target path, in the same form as {@link WorkspaceFileStat.absolutePath}. */
    readonly absolutePath: string
    /** The target was observed to be gone. */
    readonly absent: true
  }

/**
 * One frame of a workspace file watch generation. `ready` confirms that the
 * Host has initialized the target watcher, and tells the target's version then,
 * unless it is gone: whoever read that version has missed nothing. Queued and live
 * invalidations follow as `change` frames with current target metadata.
 */
export type WorkspaceFileWatchFrame =
  | { readonly kind: 'ready'; readonly version?: string }
  | { readonly kind: 'change'; readonly change: WorkspaceFileChange }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The files cannot be listed: missing subprocess, launch/execution failure, or configured timeout. */
    'workspace-file/search-failed': Record<string, never>
    /** The filesystem provider cannot initialize a watch for this target. */
    'workspace-file/watch-unsupported': { readonly path: string }
    /** No entry exists at that path inside the workspace. */
    'workspace-file/not-found': { readonly path: string }
    /** The operating system does not let the Host read the directory at that path. */
    'workspace-file/no-permission': { readonly path: string }
    /**
     * The directory listing or watch path resolves outside the Session's
     * workspace root, and the path the backend resolved does not descend from that root.
     */
    'workspace-file/outside-workspace': { readonly path: string }
    /** The requested page exceeds the configured byte cap; nothing is returned. */
    'workspace-file/too-large': { readonly path: string; readonly limit: number }
    /** The content read so far is not decodable UTF-8 text, or the page carries NUL bytes. */
    'workspace-file/not-text': { readonly path: string }
    /** The path is not a regular file, so it has no text to read. */
    'workspace-file/not-regular-file': {
      readonly path: string
      readonly kind: 'directory' | 'symlink' | 'other'
    }
    /** The path is not a directory, so it has no children to list. */
    'workspace-file/not-directory': {
      readonly path: string
      readonly kind: 'file' | 'symlink' | 'other'
    }
  }
}

/** Request to open or reveal one Host path on the Host desktop. */
export interface DesktopFileOpenRequest {
  /** File-manager navigation when requested; omission uses the default application. */
  readonly action?: 'reveal'
  /** Registered application identifier; ignored for reveal. Omission preserves the operating system default. */
  readonly application?: string
  /** Host filesystem path; Session-aware callers resolve workspace-relative paths first. */
  readonly path: string
}

/** Confirmation that the Host handed a path to its native opener. */
export interface DesktopFileOpenValue {
  readonly opened: true
}

export type { NativeFileApplication } from '@deepseek-ai/dsh-native-command/types'
