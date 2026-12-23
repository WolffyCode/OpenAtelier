/**
 * What the picker changes on disk: new items, names, copies, moves and the trash. Items are done one by one; a taken name
 * stops the rest until the user answers.
 * @module
 */
import type { OnTaken } from '@openatelier/component-files/types'
import type { ChangeFailure, HostFiles } from './host-files.ts'
import { folderOf, nameOf } from './paths.ts'

/** Items cut or copied in the picker; the computer's own clipboard is left alone. */
export interface HeldItems {
  readonly mode: 'copy' | 'cut'
  readonly paths: readonly string[]
}

/** What is going on that may take a while. */
export type BusyWith = 'copying' | 'moving' | 'trashing'

/** What the user can say to a taken name. */
export type TakenAnswer = 'keep-both' | 'replace' | 'stop'

/** What several changes came to. */
export interface BatchResult {
  /** The paths of what was done, as they are now. */
  readonly done: readonly string[]
  /** The folders in which something came or went. */
  readonly touched: ReadonlySet<string>
  readonly failure?: { readonly name: string; readonly reason: ChangeFailure }
}

/** What putting items into folders needs besides the items. */
export interface PlacingPorts {
  readonly files: HostFiles
  /** What a copy beside its original is called: `name copy.txt`. */
  readonly copyWord: string
  /** Ask what to do about a taken name. */
  readonly askTaken: (name: string) => Promise<TakenAnswer>
  readonly signal: AbortSignal
}

/** One item on its way. */
export interface Placing {
  readonly source: string
  readonly folder: string
}

/**
 * Move or copy items.
 * @param mode - which of the two.
 * @param items - the items, and where each goes.
 * @param ports - what it needs.
 * @returns what was done until the end, a failure or the user's stop.
 */
export async function placeItems(mode: 'move' | 'copy', items: readonly Placing[], ports: PlacingPorts): Promise<BatchResult> {
  const done: string[] = []
  const touched = new Set<string>()
  for (const { source, folder } of items) {
    const from = folderOf(source)
    const isInPlace = from === folder
    if (isInPlace && mode === 'move') continue
    const name = nameOf(source)
    const place = (onTaken: OnTaken) => ports.files.place({ mode, source, folder, name, onTaken }, ports.signal)
    let outcome = await place(isInPlace ? { type: 'keep-both', word: ports.copyWord } : { type: 'fail' })
    if (!outcome.ok && outcome.reason === 'taken') {
      const answer = await ports.askTaken(name)
      if (answer === 'stop') return { done, touched }
      outcome = await place({ type: answer })
    }
    if (!outcome.ok) return { done, touched, failure: { name, reason: outcome.reason } }
    done.push(outcome.path)
    touched.add(folder)
    if (mode === 'move' && from !== undefined) touched.add(from)
  }
  return { done, touched }
}

/**
 * Move items to the trash.
 * @param paths - the items.
 * @param files - the host's files.
 * @returns what was done until the end or a failure.
 */
export async function trashItems(paths: readonly string[], files: HostFiles): Promise<BatchResult> {
  const done: string[] = []
  const touched = new Set<string>()
  for (const path of paths) {
    const outcome = await files.trash(path)
    if (!outcome.ok) return { done, touched, failure: { name: nameOf(path), reason: outcome.reason } }
    done.push(path)
    const folder = folderOf(path)
    if (folder !== undefined) touched.add(folder)
  }
  return { done, touched }
}
