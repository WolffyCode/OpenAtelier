/**
 * Browser contract of the settings: the pages listed at the left of the panel, and the slot a page's content is drawn
 * in. A page is listed by {@link SettingsPanelService.registerPage}; whoever owns its settings then fills it by
 * registering `oa.settings.page` under the same id. A listed page nobody fills is blank.
 * @module @openatelier/settings/client/contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { InheritedItem } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { FontInjected, SettingsFontRowProps } from './client/FontRow.tsx'
import type { InheritedInjected } from './client/InheritedRows.tsx'

/** The slot of a page's content, keyed by the page's id. */
export const SETTINGS_PAGE_SLOT = 'oa.settings.page'
/** The slot of a line at the foot of the panel, under the content and outside what scrolls, keyed by the page's id. */
export const SETTINGS_FOOT_SLOT = 'oa.settings.foot'
/** The slot of what another plugin adds to a page, under the page's own content, keyed by the page's id. */
export const SETTINGS_EXTRA_SLOT = 'oa.settings.extra'
/** The slot at the end of the row that heads the `host` group: which host is shown, and turning to another. */
export const SETTINGS_HOST_SLOT = 'oa.settings.host'

/** The ids of the built-in pages, for whoever fills one or opens the settings on it. */
export const SETTINGS_PAGES = {
  general: 'general',
  notices: 'notices',
  canvases: 'canvases',
  appearance: 'appearance',
  shortcuts: 'shortcuts',
  uiPlugins: 'ui-plugins',
  uiPluginsInstalled: 'ui-plugins.installed',
  uiPluginsMarket: 'ui-plugins.market',
  about: 'about',
  chat: 'chat',
  files: 'files',
  terminal: 'terminal',
  chatCards: 'chat-cards',
  hostOverview: 'host-overview',
  models: 'models',
  agentMarket: 'agent-market',
  agentMarketInstalled: 'agent-market.installed',
  agentRoles: 'agent-roles',
  agentPresets: 'agent-presets',
  usage: 'usage',
} as const

/**
 * The page of one CLI, under the page of all of them.
 * @param cliId - the id the agent directory lists it under.
 * @returns the page's id.
 */
export function cliSettingsPage(cliId: string): string {
  return `${SETTINGS_PAGES.models}.${cliId}`
}

/** The three groups of pages, in the order they are listed. Pages of plugins belong to `components`. */
export const SETTINGS_GROUPS = ['system', 'components', 'host'] as const
/** One group of pages. */
export type SettingsGroup = typeof SETTINGS_GROUPS[number]

interface ListedPage {
  /** Unique among all pages; the key its content is registered under. */
  readonly id: string
  /** The page's name in the interface language, read again when the language changes. */
  readonly label: () => string
  /** Pages under the same one are listed by this, then as they were registered; 0 when left out. */
  readonly order?: number
}

/** A page listed right under a group. */
export interface SettingsTopPage extends ListedPage {
  readonly group: SettingsGroup
  readonly parent?: undefined
  /** An icon, or the plugin whose page it is: that shows the icon and color the plugin gave `ctx.pluginIcons`. */
  readonly look: { readonly icon: IconName } | { readonly plugin: string }
  /** The page has nothing of its own: opening it opens the first page under it. */
  readonly opensFirstChild?: boolean
}

/** A page listed under another one, which is not listed itself until that one is. */
export interface SettingsSubPage extends ListedPage {
  readonly parent: string
  /** The page over it leads to it, and so does the search; the tree does not list it and keeps the page over it current. */
  readonly isUnlisted?: boolean
  /**
   * The page is one side of the page over it, which its content switches between: the path over it ends there. When it is
   * unlisted as well, the page over it is the other side, and both have its name over them.
   */
  readonly isTab?: boolean
}

/** One page of the settings. */
export type SettingsPage = SettingsTopPage | SettingsSubPage

/** What the panel hands the content of a page. */
export interface SettingsPageProps {
  /** The host whose settings the panel shows; a page of the `host` group reads and writes that host's. */
  readonly hostId: HostId
  /** Close the settings. */
  readonly close: () => void
}

/** How many things wait on a page. */
export interface SettingsMarkCount {
  readonly value: number
  /** They are things that went wrong. */
  readonly isBad: boolean
}

/** One row of a page, for the search. */
export interface SettingsRowWords {
  /** The row's `anchor`. */
  readonly anchor: string
  /** Its name and other words it is looked for by. */
  readonly words: readonly string[]
}

/** The rows of a component that follow the appearance settings or are set for it alone. */
export interface InheritedRowsProps {
  /** The component, as it is registered at `ctx.appearance`. */
  readonly id: string
  /** Its rows, each under a name the component gives it. */
  readonly rows: readonly { readonly item: InheritedItem; readonly name: string }[]
}

/** What the panel hands whoever says which host is shown. */
export interface SettingsHostProps {
  readonly hostId: HostId
  /**
   * Show the settings of another host for as long as this window is open. A page of the `host` group stays; from any
   * other page the panel turns to the host's overview.
   */
  readonly showHost: (hostId: HostId) => void
}

/** `ctx.settingsPanel`, there while this window may read the settings. */
export interface SettingsPanelService {
  /**
   * Open the settings, or turn the open panel to a page.
   * @param pageId - the page; the one shown last when left out. A page not listed yet is shown once it is.
   * @param row - the `anchor` of a row of it, which is scrolled to and lights up once.
   */
  open(pageId?: string, row?: string): void
  /** Close the settings, for what is under them; nothing while they are closed. */
  close(): void
  /** Whether the settings are open. */
  readonly isOpen: HostObservable<boolean>
  /**
   * Be asked before the user leaves the page shown, or closes the settings, for as long as something on it is not saved.
   * @param ask - asks the user; calling what it is given leaves after all.
   * @returns lets go again.
   */
  hold(ask: (leave: () => void) => void): () => void
  /**
   * List a page.
   * @param page - what is listed; an id that is there already throws `OA_SETTINGS_PAGE_EXISTS`.
   * @returns take it away again.
   */
  registerPage(page: SettingsPage): () => void
  /**
   * Whether a page is listed now, for offering the way to it.
   * @param pageId - the page.
   * @returns whether it is.
   */
  hasPage(pageId: string): boolean
  /**
   * Say which rows a page has, so that the search finds the page by them and lights up the row it was found by.
   * @param pageId - the page.
   * @param rows - its rows in the interface language, or those a plugin adds to it, read again when the language changes.
   * @returns take them away again.
   */
  describeRows(pageId: string, rows: () => readonly SettingsRowWords[]): () => void
  /**
   * Put a dot on a page in the tree and on the gear: something new waits there.
   * @param pageId - the page.
   * @param label - what waits, in the interface language, read again when the language changes.
   * @param count - how many of it there are, which stands in the tree in place of the dot.
   * @returns take it away again.
   */
  markPage(pageId: string, label: () => string, count?: SettingsMarkCount): () => void
}

/** The service name of {@link SettingsPanelService}. */
export const SETTINGS_PANEL_SERVICE = 'settingsPanel'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The settings panel, provided by `@openatelier/settings`. */
    settingsPanel: SettingsPanelService
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The content of one settings page. Register under the page's id; without a registration the page is blank. */
    'oa.settings.page': { kind: 'keyed'; scope: 'root'; owner: SettingsPageProps }
    /** Cards another plugin adds under the content of one settings page. Register under the page's id; most pages have none. */
    'oa.settings.extra': { kind: 'keyed'; scope: 'root'; owner: Record<never, never> }
    /** The line at the foot of one settings page. Register under the page's id; most pages have none. */
    'oa.settings.foot': { kind: 'keyed'; scope: 'root'; owner: Record<never, never> }
    /** Which host the pages of the `host` group are about, in the row that heads the group. */
    'oa.settings.host': { kind: 'single'; scope: 'root'; owner: SettingsHostProps }
  }
  interface SlotFactoryMap {
    /**
     * The card of what a component takes from the appearance settings: following them, setting it for the component alone
     * and following again, what was not saved and a lost connection included. Its rows have their item as `anchor`.
     */
    'oa.settings.inherited': { scope: 'root'; props: InheritedRowsProps; locale: 'oaSettings'; inject: InheritedInjected }
    /** A row that picks a font: from the list of this computer, or by writing its name. */
    'oa.settings.font': { scope: 'root'; props: SettingsFontRowProps; locale: 'oaSettings'; inject: FontInjected }
  }
}
