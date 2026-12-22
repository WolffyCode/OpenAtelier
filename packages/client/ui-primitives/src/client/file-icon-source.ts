/**
 * Where file icons are drawn from when something in the application provides them, as an icon theme does. Without a
 * provider, or for what it has no drawing of, {@link FileTypeIcon} draws this package's own.
 * @module
 */
import { useSyncExternalStore } from 'react'

/** What an icon is wanted for. */
export interface FileIconRequest {
  /** The base name of the file or folder. */
  readonly name: string
  /** The base name of the folder it is in; absent where that is not known. */
  readonly parent?: string
  readonly isFolder: boolean
  /** Whether the folder is drawn open; false for a file. */
  readonly isOpen: boolean
}

/** Finds the image of a request: a URL for `<img>`, or undefined when there is none. */
export type FindFileIcon = (request: FileIconRequest) => string | undefined

/** A provider of file icons. */
export interface FileIconSource {
  /** @returns the finder in force; another function once the icons are others. */
  readonly getSnapshot: () => FindFileIcon
  /** @param listener - called after the finder changes. @returns the release. */
  readonly subscribe: (listener: () => void) => () => void
}

const NONE: FindFileIcon = () => undefined

/** The providers in the order they came; the last one is in force. */
const sources: FileIconSource[] = []
const listeners = new Set<() => void>()
let stopFollowing: (() => void) | undefined

function tell(): void {
  for (const listener of listeners) listener()
}

function followLast(): void {
  stopFollowing?.()
  stopFollowing = sources.at(-1)?.subscribe(tell)
  tell()
}

/**
 * Draw every file icon of the application from a provider.
 * @param source - the provider.
 * @returns the release; the icons are then the previous provider's again, or this package's own.
 */
export function provideFileIcons(source: FileIconSource): () => void {
  sources.push(source)
  followLast()
  let isProvided = true
  return () => {
    if (!isProvided) return
    isProvided = false
    sources.splice(sources.lastIndexOf(source), 1)
    followLast()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getSnapshot(): FindFileIcon {
  return sources.at(-1)?.getSnapshot() ?? NONE
}

/**
 * Follow the finder in force.
 * @returns the finder; the component draws again when it changes.
 */
export function useFileIcons(): FindFileIcon {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
