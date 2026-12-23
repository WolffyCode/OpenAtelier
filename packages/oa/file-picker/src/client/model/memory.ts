/**
 * What the picker keeps from one start to the next, in the browser's storage: where each caller confirmed last, the folders
 * picked last, and how folders are shown. The first two are kept for each host.
 * @module
 */
import type { HostId } from '@openatelier/hosts/client/contract'
import { z } from 'zod'
import type { PickerOrder } from './entries.ts'

/** How folders are shown. */
export type PickerViewName = 'icons' | 'list' | 'columns'

/** The dialog's size as parts of the window's, so that it fits another window as well. */
export interface PickerSize {
  readonly width: number
  readonly height: number
}

/** What the user chose for every pick. */
export interface PickerLook {
  readonly view: PickerViewName
  readonly order: PickerOrder
  readonly isShowingHidden: boolean
  /** Absent while it has the size it comes with. */
  readonly size?: PickerSize
}

/** What of the window's storage is used. */
export type PickerStorage = Pick<Storage, 'getItem' | 'setItem'>

const RECENT_KEPT = 5
const KEYS = {
  look: 'openatelier.file-picker.look', folders: 'openatelier.file-picker.last-folders', recent: 'openatelier.file-picker.recent-folders',
} as const
const DEFAULT_LOOK: PickerLook = { view: 'list', order: { by: 'name', isReversed: false }, isShowingHidden: false }

const part = z.number().positive().max(1)
const lookSchema: z.ZodType<PickerLook> = z.object({
  view: z.enum(['icons', 'list', 'columns']),
  order: z.object({ by: z.enum(['name', 'modified', 'size', 'kind']), isReversed: z.boolean() }),
  isShowingHidden: z.boolean(),
  size: z.object({ width: part, height: part }).exactOptional(),
})
const foldersSchema = z.record(z.string(), z.record(z.string(), z.string()))
const recentSchema = z.record(z.string(), z.array(z.string()))

/** The picker's memory. */
export class PickerMemory {
  /** @param storage - where it is kept. */
  constructor(private readonly storage: PickerStorage) {}

  /** @returns how folders are shown. */
  look(): PickerLook {
    return this.read(KEYS.look, lookSchema) ?? DEFAULT_LOOK
  }

  /** @param look - how folders are shown from now on. */
  keepLook(look: PickerLook): void {
    this.write(KEYS.look, look)
  }

  /**
   * Where a caller's last pick was confirmed.
   * @param host - the host picked on.
   * @param key - the caller's key.
   * @returns the folder's path, if there was one.
   */
  lastFolder(host: HostId, key: string): string | undefined {
    return this.read(KEYS.folders, foldersSchema)?.[host]?.[key]
  }

  /**
   * Keep where a pick was confirmed.
   * @param host - the host picked on.
   * @param key - the caller's key.
   * @param folder - the folder's path.
   */
  keepLastFolder(host: HostId, key: string, folder: string): void {
    const all = this.read(KEYS.folders, foldersSchema) ?? {}
    this.write(KEYS.folders, { ...all, [host]: { ...all[host], [key]: folder } })
  }

  /**
   * The folders picked last.
   * @param host - the host picked on.
   * @returns their paths, the last first.
   */
  recent(host: HostId): readonly string[] {
    return this.read(KEYS.recent, recentSchema)?.[host] ?? []
  }

  /**
   * Put a folder before the others picked last.
   * @param host - the host picked on.
   * @param folder - its path.
   */
  keepRecent(host: HostId, folder: string): void {
    const all = this.read(KEYS.recent, recentSchema) ?? {}
    const others = (all[host] ?? []).filter(path => path !== folder)
    this.write(KEYS.recent, { ...all, [host]: [folder, ...others].slice(0, RECENT_KEPT) })
  }

  private read<Value>(key: string, schema: z.ZodType<Value>): Value | undefined {
    try {
      const read = schema.safeParse(JSON.parse(this.storage.getItem(key) ?? 'null'))
      return read.success ? read.data : undefined
    } catch (error) {
      // Something else wrote there, or the storage is closed to the page: as if nothing was kept.
      console.warn('file picker: this could not be read', key, error)
      return undefined
    }
  }

  private write(key: string, value: unknown): void {
    try {
      this.storage.setItem(key, JSON.stringify(value))
    } catch (error) {
      // The storage is full or closed to the page: the pick goes through all the same.
      console.warn('file picker: this could not be kept for the next time', key, error)
    }
  }
}
