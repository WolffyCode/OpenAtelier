/**
 * What the Host tells the plugin pages, and what they ask of it; types only.
 * @module @openatelier/plugin-market/types
 */
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'

/** Where a plugin belongs in the market. */
export type PluginCategory = 'cards' | 'chat' | 'languages' | 'files' | 'themes'

/** A drawing a plugin brings along: outlines on a 24 grid, in the plugin's color. */
export interface PluginDrawing {
  readonly paths: readonly string[]
  /** The outlines are filled; else they are drawn as lines. */
  readonly isFilled: boolean
}

/** A plugin's icon as its manifest gives it. */
export interface DeclaredIcon {
  /** A name of the application's icon table, or a drawing of the plugin's own. */
  readonly glyph: string | PluginDrawing
  /** A name of the palette. */
  readonly color: string
}

/**
 * Who a plugin is from. `official` only when its package passed the check against OpenAtelier's signature; nothing a
 * package or a list says about itself counts.
 */
export type PluginOrigin = 'official' | 'personal' | 'folder'

/** One version and what it changed. */
export interface PluginRelease {
  readonly version: string
  /** ISO 8601. */
  readonly publishedAt?: string
  readonly notes: readonly LocalizedText[]
}

/** Why an installed plugin does not run as it should. */
export type PluginProblem =
  /** It failed when it started and was turned off. */
  | { readonly kind: 'broken'; readonly message: string }
  /** It needs another version of the plugin interface and was turned off. */
  | { readonly kind: 'incompatible' }
  /** Its change is saved and takes effect when the application starts again. */
  | { readonly kind: 'restart' }

/** What is installed of a plugin. */
export interface InstalledPlugin {
  readonly version: string
  readonly isEnabled: boolean
  /** In ms. */
  readonly installedAt: number
  /** The newer version that can be installed over it. */
  readonly update?: string
  readonly problem?: PluginProblem
  /** The page of the settings that is the plugin's own. */
  readonly settingsPage?: string
  /** What the plugin keeps, in its own words, while it has kept something. */
  readonly keeps?: LocalizedText
}

/** One plugin a user can install or has installed. */
export interface MarketPlugin {
  /** Its package name. */
  readonly id: string
  readonly title: LocalizedText
  readonly description: LocalizedText
  readonly icon?: DeclaredIcon
  readonly category: PluginCategory
  readonly origin: PluginOrigin
  readonly author?: string
  /** ISO 8601, of the newest version. */
  readonly publishedAt?: string
  /** The page of its source code, always https. */
  readonly source?: string
  /** How often its packages were downloaded so far, and the day that was counted. */
  readonly downloads?: { readonly total: number; readonly countedAt: string }
  /** Its preview picture, as an address of this Host. */
  readonly preview?: string
  /** The version an installation takes; undefined when none of its versions fits. */
  readonly offered?: { readonly version: string; readonly size: number }
  /** The application version it needs, while no version of it fits this one. */
  readonly needsApp?: string
  readonly isDesktopOnly: boolean
  /** Newest first. */
  readonly releases: readonly PluginRelease[]
  readonly adds: readonly LocalizedText[]
  /** What it can do, as OpenAtelier checked it; only for official plugins. */
  readonly abilities?: readonly LocalizedText[]
  /** The list it is from; undefined for one from this computer. */
  readonly listName?: string
  readonly installed?: InstalledPlugin
}

/** How the list of plugins stands. */
export interface ListStatus {
  /**
   * `none`: never fetched and out of reach. `kept`: out of reach, the one fetched last is shown. `refused`: the one that
   * came is not signed right or is older than the one shown.
   */
  readonly state: 'loading' | 'fresh' | 'kept' | 'none' | 'refused'
  /** When the shown one was fetched, in ms. */
  readonly fetchedAt?: number
}

/** A further list the user added. */
export interface AddedList {
  readonly url: string
  readonly name: string
  readonly count: number
  /** It could not be read now; what it said before is shown. */
  readonly isOutOfReach: boolean
}

/** Why something was not done. */
export type JobFailure =
  | 'network' | 'timeout' | 'disk-full' | 'permission' | 'mismatch' | 'scripts' | 'incompatible' | 'broken' | 'unknown'

/** What a queue does with one thing. A failed job stays until it is tried again or given up. */
export interface QueuedJob<Kind extends string, Failure extends string> {
  readonly id: string
  readonly kind: Kind
  readonly phase: 'queued' | 'downloading' | 'checking' | 'installing' | 'removing' | 'failed'
  /** 0 to 100 while downloading. */
  readonly percent?: number
  readonly canCancel: boolean
  readonly failure?: Failure
  /** What the failed step said, as it said it. */
  readonly detail?: string
}

/** What is going on with one plugin. */
export type PluginJob = QueuedJob<'install' | 'update' | 'remove', JobFailure>

/** A job that ended well. */
export interface DoneJob {
  readonly sequence: number
  /** The plugin's package name. */
  readonly id: string
  readonly kind: 'install' | 'update' | 'remove' | 'folder'
  readonly title: LocalizedText
  readonly version: string
  /** What the removed plugin had kept was to go as well and could not be put in the trash. */
  readonly isDataLeft?: boolean
}

/** Everything the pages draw. */
export interface MarketState {
  readonly plugins: readonly MarketPlugin[]
  readonly list: ListStatus
  /** How many plugins the main list has. */
  readonly officialCount: number
  readonly addedLists: readonly AddedList[]
  readonly jobs: readonly PluginJob[]
  /** Something finished well, for one line at the bottom; a later one has a larger number. */
  readonly lastDone?: DoneJob
}

/** A frame of the followed state: everything at first, then the parts that changed. */
export type MarketFrame =
  | { readonly type: 'baseline'; readonly value: MarketState }
  | { readonly type: 'change'; readonly value: Partial<MarketState> }

/** Why a package from this computer cannot be installed. */
export type PackageRefusal =
  | { readonly kind: 'not-plugin' }
  | { readonly kind: 'older'; readonly installed: string }
  | { readonly kind: 'installed' }
  | { readonly kind: 'impostor' }
  | { readonly kind: 'incompatible'; readonly needsApp?: string }

/** What a package file or a plugin folder holds, read without running any of it. */
export interface InspectedPackage {
  /** Installs exactly what was read here, whatever becomes of the file; undefined when it is refused. */
  readonly ticket?: string
  /** Undefined when it is no plugin. */
  readonly plugin?: MarketPlugin
  /** The commands its installation runs. */
  readonly scripts: readonly string[]
  readonly refusal?: PackageRefusal
}

/** How adding a list ended. */
export type AddListResult = 'added' | 'known' | 'unreadable'
