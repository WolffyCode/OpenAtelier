/**
 * Files between the page and the computer, as far as what runs the page lets it: the desktop application tells where a
 * dropped or pasted file is, drags files out, and pastes on a menu's behalf. A browser does none of it.
 * @module
 */
import type { TreeItem } from './clipboard.ts'

/** What the desktop application's window offers. */
interface DesktopWindow {
  readonly __DSH_HOST_PATHS__?: { readonly pathFor: (file: File) => string }
  readonly dshDesktop?: { readonly hostFiles?: DesktopHostFiles }
}

/** The part of the desktop application's bridge that is for trees. */
interface DesktopHostFiles {
  /** Drag files out of the window, from within a `dragstart`. @param paths - absolute paths. */
  readonly startDrag: (paths: readonly string[]) => void
  /** Paste as the Edit menu does: whatever has the keyboard gets a `paste`. */
  readonly paste: () => void
}

/** Files that came from another program. */
export interface IncomingFiles {
  /** Those whose place is known. */
  readonly items: readonly TreeItem[]
  /** A picture without a file, as a screenshot is. */
  readonly picture: File | undefined
  /** Whether there were files whose place the page is not told. */
  readonly hasUnplaced: boolean
  /** Whether the page is told of files at all. */
  readonly isTold: boolean
}

function desktop(): DesktopWindow {
  return window as DesktopWindow
}

/**
 * Read the files of a drop or a paste; only while its event runs, as they are gone after it.
 * @param transfer - what the event carries.
 * @returns the files.
 */
export function incomingFiles(transfer: DataTransfer | null): IncomingFiles {
  const pathFor = desktop().__DSH_HOST_PATHS__?.pathFor
  const items: TreeItem[] = []
  let picture: File | undefined
  let hasUnplaced = false
  for (const item of transfer?.items ?? []) {
    const file = item.kind === 'file' ? item.getAsFile() : null
    if (file === null) continue
    const path = pathFor?.(file) ?? ''
    if (path !== '') {
      items.push({ path, name: path.slice(path.lastIndexOf('/') + 1), isFolder: item.webkitGetAsEntry()?.isDirectory === true })
      continue
    }
    if (file.type === 'image/png') picture ??= file
    else hasUnplaced = true
  }
  return { items, picture, hasUnplaced, isTold: pathFor !== undefined }
}

/** Whether files can be dragged out of the window. */
export function canDragOut(): boolean {
  return desktop().dshDesktop?.hostFiles !== undefined
}

/** Whether the page is told where another program's files are. */
export function knowsPlaces(): boolean {
  return desktop().__DSH_HOST_PATHS__ !== undefined
}

/** Drag files out of the window. @param paths - absolute paths. */
export function dragOut(paths: readonly string[]): void {
  desktop().dshDesktop?.hostFiles?.startDrag(paths)
}

/** A paste that was asked for comes at once, or not at all. */
const PASTE_WITHIN_MS = 1000

/**
 * Paste on behalf of a menu or a key the browser knows nothing of.
 * @param onFiles - given what the clipboard holds.
 * @returns false where the page cannot ask; the caller then has only what this window holds.
 */
export function askForPaste(onFiles: (incoming: IncomingFiles) => void): boolean {
  const hostFiles = desktop().dshDesktop?.hostFiles
  if (hostFiles === undefined) return false
  const hear = (event: ClipboardEvent): void => {
    // Whatever has the keyboard is not what this paste is for.
    event.preventDefault()
    event.stopImmediatePropagation()
    stop()
    onFiles(incomingFiles(event.clipboardData))
  }
  const stop = (): void => {
    window.clearTimeout(timer)
    window.removeEventListener('paste', hear, { capture: true })
  }
  const timer = window.setTimeout(stop, PASTE_WITHIN_MS)
  window.addEventListener('paste', hear, { capture: true })
  hostFiles.paste()
  return true
}
