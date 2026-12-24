/**
 * Browser contract of the settings: the pages listed at the left of the panel, and the slot a page's content is drawn
 * in. A page is listed by {@link SettingsPanelService.registerPage}; whoever owns its settings then fills it by
 * registering `oa.settings.page` under the same id. A listed page nobody fills is blank.
 * @module @openatelier/settings/client/contract
 */
import type { HostId } from '@openatelier/hosts/client/contract'
import type { IconName } from '@openatelier/ui-brand/client/icons'

/** The slot of a page's content, keyed by the page's id. */
export const SETTINGS_PAGE_SLOT = 'oa.settings.page'
/** The slot of a line at the foot of the panel, under the content and outside what scrolls, keyed by the page's id. */
export const SETTINGS_FOOT_SLOT = 'oa.settings.foot'
/** The slot at the end of the row that heads the `host` group: which host is shown, and turning to another. */
export const SETTINGS_HOST_SLOT = 'oa.settings.host'

/** The ids of the built-in pages, for whoever fills one or opens the settings on it. */
export const SETTINGS_PAGES = {
  general: 'general',
  notices: 'notices',
  canvases: 'canvases',
  appearance: 'appearance',
  fonts: 'appearance.fonts',
  shortcuts: 'shortcuts',
  uiPlugins: 'ui-plugins',
  uiPluginsInstalled: 'ui-plugins.installed',
  uiPluginsMarket: 'ui-plugins.market',
  about: 'about',
  chat: 'chat',
  files: 'files',
  chatCards: 'chat-cards',
  hostOverview: 'host-overview',
  models: 'models',
  agentPlugins: 'agent-plugins',
  agentPluginsInstalled: 'agent-plugins.installed',
  agentPluginsMarket: 'agent-plugins.market',
} as const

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
  /** The page is one side of the page over it, which its content switches between: the path over it ends there. */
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
   */
  open(pageId?: string): void
  /** Close the settings, for what is under them; nothing while they are closed. */
  close(): void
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
    /** The line at the foot of one settings page. Register under the page's id; most pages have none. */
    'oa.settings.foot': { kind: 'keyed'; scope: 'root'; owner: Record<never, never> }
    /** Which host the pages of the `host` group are about, in the row that heads the group. */
    'oa.settings.host': { kind: 'single'; scope: 'root'; owner: SettingsHostProps }
  }
}
