/**
 * Bringing items into a folder one after another (目录树规格 3.6): each taken name is asked about, or answered as the
 * user said for the rest, and two folders of one name can be brought together item by item.
 * @module
 */
import type { OnTaken, TreePlace } from '../types.ts'
import type { ChangeFailure, Disk, NotDone } from './disk.ts'
import type { Change } from './history.ts'

/** What the user can answer when a name is taken; `merge` only where both are folders. */
export type TakenAnswer = 'merge' | 'keep-both' | 'replace' | 'skip' | 'stop'

/** What the user decided about a taken name, for it alone or for the rest of its kind too. */
export interface TakenDecision {
  readonly answer: TakenAnswer
  readonly isForAll: boolean
}

/** An item on its way. */
export interface CarriedItem {
  readonly name: string
  readonly place: TreePlace
}

/**
 * What meets under one name: `alike` where neither is a folder, `folders` where both are, and otherwise which would take
 * the place of the other. Only the Host knows, as the browser is not told what a pasted item is.
 */
export type Clash = 'alike' | 'folders' | 'file-over-folder' | 'folder-over-file'

/** A taken name to ask about. */
export interface TakenName {
  readonly name: string
  readonly folder: TreePlace
  /** What meets; two folders can be brought together. */
  readonly clash: Clash
  /** Whether more items may meet the same, so that one answer can do for them; a file and a folder are always asked about. */
  readonly hasMore: boolean
}

/** What the carrying asks for. */
export interface CarryingPorts {
  readonly disk: Pick<Disk, 'transfer' | 'contents' | 'trash'>
  readonly mode: 'move' | 'copy'
  /** The word in the name of an item put beside another. */
  readonly copyWord: string
  readonly signal: AbortSignal
  readonly ask: (taken: TakenName) => Promise<TakenDecision>
  /** Another item is on its way. @param name - its name. */
  readonly onItem: (name: string) => void
  /** How far the files of one item are. */
  readonly onFile: (done: number, total: number) => void
}

/** An item that did not come, and why. */
export interface NotCarried {
  readonly name: string
  readonly code: ChangeFailure
}

/** What `settle` came to: a way to put the item, or that it stays. */
type Settled = OnTaken | 'merge' | 'skip'

/** What the Host said meets; undefined when what had the name was gone again before the Host could look. */
function clashOf({ code, source, occupant }: NotDone): Clash | undefined {
  if (code !== 'file-change/name-taken' || source === undefined || occupant === undefined) return undefined
  if (source === 'folder') return occupant === 'folder' ? 'folders' : 'folder-over-file'
  return occupant === 'folder' ? 'file-over-folder' : 'alike'
}

function placeIn(folder: TreePlace, name: string): TreePlace {
  return { root: folder.root, path: folder.path === '' ? name : `${folder.path}/${name}` }
}

/** One command's carrying. */
export class Carrying {
  /** What happened, in its order. */
  readonly changes: Change[] = []
  readonly failures: NotCarried[] = []
  private readonly remembered = new Map<Clash, Settled>()
  private hasBeenStopped = false

  /** @param ports - what it asks for. */
  constructor(private readonly ports: CarryingPorts) {}

  /** The user stopped it, or its tab is gone. */
  get isStopped(): boolean {
    return this.hasBeenStopped || this.ports.signal.aborted
  }

  /**
   * Bring one item into a folder.
   * @param item - the item.
   * @param folder - the folder.
   * @param options - how.
   * @param options.isBeside - put it beside whatever has its name without asking, as a duplicate is.
   * @param options.hasMore - whether more items follow.
   * @returns where it is; undefined when it did not come.
   */
  async bring(
    item: CarriedItem, folder: TreePlace, { isBeside, hasMore }: { readonly isBeside: boolean; readonly hasMore: boolean },
  ): Promise<TreePlace | undefined> {
    const { disk, mode, signal, onFile, onItem, copyWord } = this.ports
    const beside: OnTaken = { type: 'keep-both', word: copyWord }
    let onTaken: OnTaken = isBeside ? beside : { type: 'fail' }
    onItem(item.name)
    for (;;) {
      const outcome = await disk.transfer({ mode, source: item.place, folder, name: item.name, onTaken }, signal, onFile)
      if (outcome.ok) {
        this.changes.push(...outcome.value.changes)
        return outcome.value.at
      }
      if (signal.aborted) return undefined
      const clash = clashOf(outcome)
      if (clash === undefined || onTaken.type !== 'fail') {
        this.changes.push(...outcome.changes ?? [])
        this.failures.push({ name: item.name, code: outcome.code })
        return undefined
      }
      const settled = await this.settle({ name: item.name, folder, clash, hasMore })
      if (settled === 'skip') return undefined
      if (settled === 'merge') return this.merge(item, placeIn(folder, item.name), hasMore)
      onTaken = settled.type === 'keep-both' ? beside : settled
    }
  }

  /** Bring what is in a folder into the one that has its name. A folder left empty by it goes to the trash. */
  private async merge(source: CarriedItem, into: TreePlace, hasMore: boolean): Promise<TreePlace | undefined> {
    const { disk, mode } = this.ports
    const listed = await disk.contents(source.place)
    if (!listed.ok) {
      this.failures.push({ name: source.name, code: listed.code })
      return undefined
    }
    const { names } = listed.value
    for (const [index, name] of names.entries()) {
      if (this.isStopped) return into
      const isLast = index === names.length - 1
      await this.bring({ name, place: placeIn(source.place, name) }, into, { isBeside: false, hasMore: hasMore || !isLast })
    }
    if (mode === 'copy' || this.isStopped) return into
    const left = await disk.contents(source.place)
    if (!left.ok || left.value.emptyMark === undefined) return into
    const [trashed] = await disk.trash([{ ...source.place, expected: left.value.emptyMark }])
    if (trashed?.ok === true) this.changes.push(trashed.value)
    return into
  }

  private async settle(taken: TakenName): Promise<Settled> {
    const { clash } = taken
    const remembered = this.remembered.get(clash)
    if (remembered !== undefined) return remembered
    // An answer about files is none about a whole folder, nor the other way round.
    const isOfOneKind = clash === 'alike' || clash === 'folders'
    const { answer, isForAll } = await this.ports.ask({ ...taken, hasMore: taken.hasMore && isOfOneKind })
    if (answer === 'stop') {
      this.hasBeenStopped = true
      return 'skip'
    }
    const settled = answer === 'skip' || answer === 'merge' ? answer : { type: answer } as const
    if (isForAll && isOfOneKind) this.remembered.set(clash, settled)
    return settled
  }
}
