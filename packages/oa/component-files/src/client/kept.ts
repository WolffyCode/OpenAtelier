/**
 * What the plugin keeps from one start to the next besides its tabs, for all of them: the folders the user gave a color,
 * the directories opened last, and what they chose for every tree. It is kept in the browser's storage, and another
 * window's changes come here too.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { VERSION_CONTROL_NAMES } from '@deepseek-ai/dsh-api-workspace-files/never-listed'
import { z } from 'zod'
import type { FilesView } from '../contract.ts'
import type { Change } from './history.ts'
import { DEFAULT_NESTING, type NestingRule } from './nesting.ts'
import { pathIn } from './paths.ts'
import { viewSchema } from './state.ts'

/** The colors a folder can have, in the order they are offered. */
export const FOLDER_COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple'] as const
/** One of {@link FOLDER_COLORS}. */
export type FolderColor = (typeof FOLDER_COLORS)[number]

/** A directory opened before. */
export interface RecentDirectory {
  /** Its absolute path. */
  readonly path: string
  /** When it was opened last, in milliseconds. */
  readonly openedAt: number
}

const COLORS_KEY = 'openatelier.files.folder-colors'
const RECENT_KEY = 'openatelier.files.recent-directories'
/** How many directories opened before are offered (目录树规格 2.5). */
const RECENT_KEPT = 5

const SETTINGS_KEY = 'openatelier.files.settings'

/** What the user chose for every tree. */
export interface TreeSettings {
  /** What of the defaults is changed. */
  readonly view: Partial<FilesView>
  readonly isShowingHidden: boolean
  /** Names, and relative paths with a `/`, that a tree neither lists nor searches until the user chooses others for its directory. */
  readonly excluded: readonly string[]
  readonly nesting: readonly NestingRule[]
}

/** Version control's own folders, and what the operating system writes into every folder. */
export const DEFAULT_SETTINGS: TreeSettings = {
  view: {}, isShowingHidden: true, excluded: [...VERSION_CONTROL_NAMES, '.DS_Store', 'Thumbs.db'], nesting: DEFAULT_NESTING,
}

const settingsSchema: z.ZodType<TreeSettings> = z.strictObject({
  view: viewSchema, isShowingHidden: z.boolean(), excluded: z.array(z.string()),
  nesting: z.array(z.strictObject({ file: z.string(), under: z.array(z.string()) })),
})
const colorsSchema: z.ZodType<Readonly<Record<string, FolderColor>>> = z.record(z.string(), z.enum(FOLDER_COLORS))
const recentSchema: z.ZodType<readonly RecentDirectory[]> = z.array(z.strictObject({ path: z.string(), openedAt: z.number() }))

/** What keeping needs of the window. */
export type KeepingWindow = Pick<Window, 'localStorage' | 'addEventListener' | 'removeEventListener'>

/** One value in the browser's storage. */
class Kept<Value> {
  readonly source: ValueSource<Value>
  private readonly hear = (event: Event): void => {
    if ((event as StorageEvent).key === this.key) this.source.set(this.read())
  }

  constructor(
    private readonly window: KeepingWindow, private readonly key: string, private readonly schema: z.ZodType<Value>,
    private readonly nothing: Value,
  ) {
    this.source = new ValueSource(this.read())
    window.addEventListener('storage', this.hear)
  }

  dispose(): void {
    this.window.removeEventListener('storage', this.hear)
  }

  set(value: Value): void {
    this.source.set(value)
    try {
      this.window.localStorage.setItem(this.key, JSON.stringify(value))
    } catch (error) {
      // The storage is full or closed to the page: the value holds until the window closes.
      console.warn('files: this could not be kept for the next start', this.key, error)
    }
  }

  private read(): Value {
    try {
      const read = this.schema.safeParse(JSON.parse(this.window.localStorage.getItem(this.key) ?? 'null'))
      return read.success ? read.data : this.nothing
    } catch (error) {
      // What is there is no JSON, or the storage is closed to the page; either way nothing is known.
      void error
      return this.nothing
    }
  }
}

/** The window's kept folder colors and directories. */
export class KeptThings {
  private readonly keptColors: Kept<Readonly<Record<string, FolderColor>>>
  private readonly keptRecent: Kept<readonly RecentDirectory[]>
  private readonly keptSettings: Kept<TreeSettings>
  /** The color of each folder that has one, by its absolute path. */
  readonly colors: HostObservable<Readonly<Record<string, FolderColor>>>
  /** The directories opened last, the latest first. */
  readonly recent: HostObservable<readonly RecentDirectory[]>
  /** What the user chose for every tree. */
  readonly settings: HostObservable<TreeSettings>

  /** @param window - the browser's window. */
  constructor(window: KeepingWindow) {
    this.keptColors = new Kept(window, COLORS_KEY, colorsSchema, {})
    this.keptRecent = new Kept(window, RECENT_KEY, recentSchema, [])
    this.keptSettings = new Kept(window, SETTINGS_KEY, settingsSchema, DEFAULT_SETTINGS)
    this.settings = this.keptSettings.source
    this.colors = this.keptColors.source
    this.recent = this.keptRecent.source
  }

  /** Stop hearing of other windows. */
  dispose(): void {
    this.keptColors.dispose()
    this.keptRecent.dispose()
    this.keptSettings.dispose()
  }

  /** Choose for every tree. @param change - the choices. */
  changeSettings(change: Partial<TreeSettings>): void {
    this.keptSettings.set({ ...this.settings.getSnapshot(), ...change })
  }

  /**
   * Give folders a color.
   * @param paths - their absolute paths.
   * @param color - the color; undefined takes theirs away.
   */
  setColor(paths: readonly string[], color: FolderColor | undefined): void {
    const chosen = new Set(paths)
    const others = Object.entries(this.colors.getSnapshot()).filter(([path]) => !chosen.has(path))
    const own = color === undefined ? [] : paths.map(path => [path, color] as const)
    this.keptColors.set(Object.fromEntries([...others, ...own]))
  }

  /**
   * Let the colors go where the folders went.
   * @param changes - what happened on disk.
   */
  follow(changes: readonly Change[]): void {
    const before = this.colors.getSnapshot()
    let entries = Object.entries(before)
    for (const change of changes) {
      if (change.type !== 'moved') continue
      const [from, to] = [change.from, change.to].map(({ root, path }) => path === '' ? root : pathIn(root, path)) as [string, string]
      entries = entries.map(([path, color]) => path === from || path.startsWith(`${from}/`) ? [`${to}${path.slice(from.length)}`, color] : [path, color])
    }
    const after = Object.fromEntries(entries)
    if (JSON.stringify(after) !== JSON.stringify(before)) this.keptColors.set(after)
  }

  /**
   * Note that a directory was opened.
   * @param path - its absolute path.
   * @param now - the time, in milliseconds.
   */
  opened(path: string, now: number): void {
    const others = this.recent.getSnapshot().filter(directory => directory.path !== path)
    this.keptRecent.set([{ path, openedAt: now }, ...others].slice(0, RECENT_KEPT))
  }

  /** Offer a directory no more. @param path - its absolute path. */
  forget(path: string): void {
    this.keptRecent.set(this.recent.getSnapshot().filter(directory => directory.path !== path))
  }
}
