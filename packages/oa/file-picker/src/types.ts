/**
 * What crosses between the file picker's browser half and its Host half, the `filePlaces` Remote.
 * @module @openatelier/file-picker/types
 */
// Import the protocol so that the declaration at the end adds to its error map.
import type {} from '@deepseek-ai/dsh-typert-protocol'

/** What a place is, which decides its icon. */
export type PlaceKind = 'home' | 'desktop' | 'documents' | 'downloads' | 'applications' | 'folder' | 'volume' | 'cloud'

/** A folder offered beside the listing. */
export interface Place {
  /** Its name as the system shows it; empty where the system gives none and the kind says what it is. */
  readonly label: string
  /** Its absolute path. */
  readonly path: string
  readonly kind: PlaceKind
}

/** The colors a Finder tag can have; `none` is a tag of the user's own. */
export type TagColor = 'none' | 'gray' | 'green' | 'purple' | 'blue' | 'yellow' | 'red' | 'orange'

/** A Finder tag. */
export interface PlaceTag {
  readonly name: string
  readonly color: TagColor
}

/** The folders keys go to, whether or not they are listed; absent when the computer has none. */
export interface KnownPlaces {
  readonly home: string
  readonly desktop?: string
  readonly documents?: string
  readonly downloads?: string
}

/** Everything beside the listing that the computer tells. */
export interface Places {
  readonly favorites: readonly Place[]
  /** Disks and cloud drives. */
  readonly locations: readonly Place[]
  readonly tags: readonly PlaceTag[]
  readonly known: KnownPlaces
}

/** What an item is; a link counts as what it leads to. */
export interface FoundItem {
  readonly name: string
  readonly path: string
  readonly isFolder: boolean
}

/** The items with a tag. */
export interface TaggedItems {
  readonly items: readonly FoundItem[]
  /** There are more; these are the first. */
  readonly isCut: boolean
}

/** A folder somewhere on the computer whose name is like what was typed. */
export interface Suggestion {
  readonly name: string
  readonly path: string
  /** Which characters of {@link name} matched, by index. */
  readonly hits: readonly number[]
}

/** The file a picked path leads to. */
export interface FileTarget {
  /** Its own absolute path, with every link followed. */
  readonly path: string
  /** Its size in bytes. */
  readonly size: number
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** This computer has no tags, or its index did not answer. */
    'file-places/tags-unavailable': { readonly tag: string }
    /** A path leads to no file, or to one the application may not read. */
    'file-places/no-file': { readonly path: string }
  }
}
