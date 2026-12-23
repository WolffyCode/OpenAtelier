/** The files of a host kept in memory, for a picker that is tested without one. */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/client/contract'
import { vi } from 'vitest'
import type { PickOptions, PickResult } from '../../src/contract.ts'
import type { Places, Suggestion, TaggedItems } from '../../src/types.ts'
import { HostFiles, type PickerRemotes } from '../../src/client/model/host-files.ts'
import { PickerMemory } from '../../src/client/model/memory.ts'
import { folderOf, nameOf, pathIn } from '../../src/client/model/paths.ts'
import { Picker, type HeldSlot } from '../../src/client/model/picker.ts'

/** The host every test picks on. */
export const HOST = brandString<HostId>('local')
/** Its home folder. */
export const HOME = '/Users/me'

const answer = <Value>(value: Value) => Promise.resolve({ ok: true as const, value })

interface TransferAsked {
  readonly mode: string
  readonly source: { readonly root: string; readonly path: string }
  readonly folder: { readonly root: string }
  readonly name: string
  readonly onTaken: { readonly type: string; readonly word?: string }
}

/** Folders and files by path; a path that ends with `/` is a folder. */
export class MemoryDisk {
  readonly items = new Map<string, 'directory' | 'file' | 'other'>()
  readonly closed = new Set<string>()
  readonly revealed: string[] = []
  suggestions: readonly Suggestion[] = []
  tagged: TaggedItems = { items: [], isCut: false }
  /** Pages hold this many items. */
  pageSize = 200

  constructor(paths: readonly string[]) {
    for (const path of [`${HOME}/`, ...paths]) this.add(path)
  }

  /** Put an item, and the folders it is in, on the disk. */
  add(path: string): void {
    const isFolder = path.endsWith('/')
    const own = isFolder && path !== '/' ? path.slice(0, -1) : path
    this.items.set(own, isFolder ? 'directory' : 'file')
    const above = folderOf(own)
    if (above !== undefined && !this.items.has(above)) this.add(above === '/' ? above : `${above}/`)
  }

  private inside(folder: string): string[] {
    return [...this.items.keys()].filter(path => folderOf(path) === folder)
  }

  private async* list(folder: string) {
    await Promise.resolve()
    if (this.closed.has(folder)) throw new RemoteError('workspace-file/no-permission', 'closed', { path: folder })
    if (this.items.get(folder) !== 'directory') throw new RemoteError('workspace-file/not-found', 'gone', { path: folder })
    const entries = this.inside(folder).map(path => ({ name: nameOf(path), type: this.items.get(path) ?? 'other' }))
    for (let at = 0; at === 0 || at < entries.length; at += this.pageSize) {
      yield { path: folder, entries: entries.slice(at, at + this.pageSize) }
    }
  }

  private move(from: string, to: string, isCopy: boolean): void {
    for (const [path, type] of [...this.items]) {
      if (path !== from && !path.startsWith(`${from}/`)) continue
      this.items.set(to + path.slice(from.length), type)
      if (!isCopy) this.items.delete(path)
    }
  }

  /** The Host's side, as the picker is given it. */
  remotes(): PickerRemotes {
    const places: Places = {
      favorites: [{ label: 'me', path: HOME, kind: 'home' }], locations: [{ label: 'Macintosh HD', path: '/', kind: 'volume' }],
      tags: [], known: { home: HOME, desktop: `${HOME}/Desktop` },
    }
    return {
      workspaceFiles: {
        list: (_place: unknown, folder: string) => this.list(folder),
        // Every file holds the first five letters of its name, given two at a time.
        readBytes: (_place: unknown, path: string, { range }: { range: { offset: number } }) => {
          const content = new TextEncoder().encode(nameOf(path).slice(0, 5))
          const data = content.slice(range.offset, range.offset + 2)
          return answer({ data, eof: range.offset + data.length >= content.length })
        },
      },
      filePlaces: {
        places: () => answer(places), tagged: () => answer(this.tagged), suggest: () => answer(this.suggestions),
        fileTarget: (path: string) => this.items.get(path) === 'file'
          ? answer({ path, size: nameOf(path).slice(0, 5).length })
          : Promise.reject(new RemoteError('file-places/no-file', 'gone', { path })),
        unreadable: (paths: readonly string[]) => answer(paths.filter(path => this.closed.has(path))),
      },
      fileChanges: {
        create: ({ folder, path, isFolder }: { folder: { root: string }; path: string; isFolder: boolean }) => {
          const made = pathIn(folder.root, path)
          if (this.items.has(made)) return answer({ existing: 1 })
          this.items.set(made, isFolder ? 'directory' : 'file')
          return answer({ existing: 0 })
        },
        transfer: async function* (this: MemoryDisk, request: TransferAsked) {
          await Promise.resolve()
          const source = pathIn(request.source.root, request.source.path)
          let name = request.name
          if (this.items.has(pathIn(request.folder.root, name))) {
            if (request.onTaken.type === 'fail') throw new RemoteError('file-change/name-taken', 'taken', { name } as never)
            if (request.onTaken.type === 'keep-both') name = `${name} ${request.onTaken.word ?? '2'}`
          }
          this.move(source, pathIn(request.folder.root, name), request.mode === 'copy')
          yield { type: 'done', name }
        }.bind(this),
        trash: (items: readonly { root: string; path: string }[]) => {
          for (const { root, path } of items) this.move(pathIn(root, path), `/.trash/${path}`, false)
          return answer(items.map(() => ({ status: 'trashed' })))
        },
      },
      reveal: (path: string) => {
        this.revealed.push(path)
        return Promise.resolve()
      },
    } as unknown as PickerRemotes
  }

}

/** What a picker remembers, kept for as long as the test. */
export function memoryOf(kept = new Map<string, string>()): PickerMemory {
  return new PickerMemory({ getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value) } })
}

/** Open a picker over a disk, and wait until its first folder is listed. */
export async function openPicker(
  disk: MemoryDisk, options: Partial<PickOptions> = {}, memory = memoryOf(), held: HeldSlot = { current: undefined },
) {
  const finish = vi.fn<(result: PickResult | undefined) => void>()
  const copyText = vi.fn((_text: string) => Promise.resolve())
  const picker = new Picker({ mode: 'directory', title: 'Choose', confirmLabel: 'Open', ...options }, {
    hostId: HOST, files: new HostFiles(disk.remotes()), memory, held, copyText, copyWord: () => 'copy', finish,
  })
  const state = () => picker.state.getSnapshot()
  const listed = () => vi.waitFor(() => {
    if (state().listing.status !== 'complete' && state().listing.status !== 'failed') throw new Error('still listing')
  })
  const names = () => state().rows.map(row => row.entry.name)
  const rowOf = (name: string) => {
    const row = state().rows.find(({ entry }) => entry.name === name)
    if (row === undefined) throw new Error(`no row ${name}`)
    return row
  }
  await listed()
  return { picker, state, listed, names, rowOf, finish, copyText, selected: () => [...state().selection.paths] }
}
