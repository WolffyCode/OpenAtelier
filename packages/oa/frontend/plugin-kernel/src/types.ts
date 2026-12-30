import type {
  AgentHistory, Args, DirectorySuggestions, FileReadResult, FileUploadResult, methods, PluginClient,
  PluginStream, PreferenceEdit, PreferencesFeed, ReadingPosition, RemoteError, ProviderSnapshot, SessionOutboundMessage,
} from '@openatelier/contracts-backend'
import type {
  Contribution, Json, PluginManifest, PluginRecord, SettingsGroup, SettingsRowWords, SettingsSubPage,
} from '@openatelier/contracts-plugin'
import type { ComponentEvents, ComponentView, LinkItem, TabRecord, Tile } from '@openatelier/frontend-canvas'
import type { element, icon, menu, toast, confirm } from '@openatelier/frontend-ui-base'

export type ConnectionListener = (online: boolean, failure?: RemoteError) => void | Promise<void>

/** Subscribers hear the current result immediately if the page has already connected or failed. */
export interface PluginConnection {
  readonly online: boolean
  subscribe(listener: ConnectionListener): Dispose
  reconnect(): void
}
export interface ModelContext {
  readonly api: Business
  readonly connection: PluginConnection
  readonly events: ModelEvents
}
export interface ModelEvents {
  close(ids: ReadonlySet<string>): void
  patch(ids: ReadonlySet<string>, patch: Partial<Omit<TabRecord, 'id' | 'kind' | 'hostId' | 'reading'>>): void
  status(ids: ReadonlySet<string>, title: string, status: string): void
  /** Resolves once everything patched so far is stored, and rejects if that is impossible. */
  saved(): Promise<void>
}
// A subscription opens with one complete read per active directory, through the model's own authorised API.
export type ProviderUpdate = {
  signal: AbortSignal
  snapshot(cwd: string | undefined, read: () => Promise<ProviderSnapshot>): Promise<ProviderSnapshot>
} | Extract<SessionOutboundMessage, { type: 'providers_snapshot_update' }>['payload']

/** One pool per registered model. View replacement does not stop or reconnect it. */
export interface Models {
  readonly exposed: readonly string[]
  providers?(update: ProviderUpdate): void
  unfinished?(tab: TabRecord): readonly string[]
  reconcile(tabs: TabRecord[]): void
  model(tab: TabRecord): object | undefined
  openChild?(parent: TabRecord, child: AgentHistory['entries'][number]['agent']): boolean
  observe?(tab: TabRecord, events: ComponentEvents): () => void
  dispose(): void
}

export type Dispose = () => void
/** The host binds the caller identity, never the plugin. */
export interface Business {
  invoke(id: string, input?: unknown): ReturnType<PluginClient['invoke']>
  subscribe(id: string, input?: unknown): ReturnType<PluginClient['subscribe']>
  connect(id: string, input?: unknown): ReturnType<PluginClient['connect']>
}
export type UI = { element: typeof element; icon: typeof icon; menu: typeof menu; toast: typeof toast; confirm: typeof confirm }
export interface OpenRequest {
  kind: string
  id?: string
  beside?: string
  target?: TabRecord['target']
  state?: Record<string, Json>
}
export interface Context {
  readonly signal: AbortSignal
  readonly api: Business
  readonly ui: UI
  readonly tab?: Readonly<TabRecord>
  readonly input?: unknown
  open(request: OpenRequest): string
  notify(message: string): void
}
/** src only identifies an image in the referenced reply. The shell resolves the actual file. */
export type ImageReference =
  | { row: string; src: string; attachmentId?: never }
  | { attachmentId: string; row?: string; src?: never }

/** Bound by the shell to one live tab. The caller cannot choose another tab, host or base directory. */
export interface ChatTabCommands {
  suggestDirectories(options: Pick<Args<typeof methods.suggestDirectories>[0], 'query' | 'limit' | 'matchMode'>): Promise<DirectorySuggestions>
  /** Accept only files from the user's picker, drop or paste in this view. */
  uploadFile(file: File, signal?: AbortSignal): Promise<FileUploadResult>
  readImage(ref: ImageReference, signal?: AbortSignal): Promise<FileReadResult>
  readPreferences(): PluginStream<PreferencesFeed>
  editPreferences(edit: PreferenceEdit): Promise<void>
  openUrl?(url: string): Promise<void>
  openFile?(path: string, line?: number): Promise<void>
  openAgent?(agentId: string): Promise<void>
}

export interface ViewContext<M extends object = object> extends Context {
  closeSelf(): void
  readonly root: HTMLElement
  readonly model?: M
  readonly chat?: ChatTabCommands
  reconnect(): void
  read(reading?: ReadingPosition): void
  openLinked(point: string, kind: string): void
  /** Given to a page in the settings. */
  readonly page?: SettingsPage
  /** Given to the view that draws the settings panel. */
  readonly settings?: SettingsPanel
}
export type Mount<M extends object = object> = (context: ViewContext<M>) => ComponentView | Dispose | void
export type Run = (context: Context) => unknown

/** Its code did not arrive, which a page of an older version mends by loading anew, or could not draw. */
export type ViewFailure = 'missing' | 'broken'
export interface FoldedRows { read(): readonly string[]; write(ids: readonly string[]): void }

/** What the panel offers the page it shows. Moving between the pages below one page does not mount it again. */
export interface SettingsPage {
  /** The page below this one that shows. Nothing while this page itself shows. */
  current(): string | undefined
  /** @param id - Any page of the settings. One below this page, or this page itself, keeps it mounted. */
  show(id: string): void
  onShow(listener: (id: string | undefined) => void): Dispose
  /** Hears when what is registered changes, which is also when the answer of pageOf can. */
  subscribe(update: () => void): Dispose
  /** What scrolls the page. */
  readonly scroller: HTMLElement
  /** Go to the first page of a plugin, if it has one. */
  pageOf(owner: string): (() => void) | undefined
  /** The page could not be drawn after all. It is taken down, and a way to repair it takes its place. */
  failed(reason: ViewFailure): void
}
/** A row of the settings. A page whose plugin failed keeps its row and says so when it opens. */
export interface SettingsRow {
  readonly id: string
  readonly owner: string
  readonly label: string
  readonly glyph: string
  /** Only what the user installed is coloured. */
  readonly color?: string
  readonly group: SettingsGroup
  readonly opensFirstChild: boolean
  readonly pages: readonly Readonly<SettingsSubPage>[]
  readonly rows: readonly Readonly<SettingsRowWords>[]
}
/** Shown at the end of a row while the settings are open. */
export interface SettingsMark {
  /** How many things wait there. A dot stands for them without it. */
  text?: string
  title: string
  tone?: 'bad'
}
export interface SettingsPanel {
  /** The page that was asked for. */
  readonly start?: string
  /** Where to go when the page that shows has left with its plugin. */
  home(): string
  rows(): readonly SettingsRow[]
  subscribe(update: () => void): Dispose
  watchMark(id: string, show: (mark: SettingsMark | undefined) => void): Dispose
  /** Draw one page. A page that cannot be drawn is replaced by the reason and a way to repair it, so this never throws. */
  mount(root: HTMLElement, id: string, frame: Omit<SettingsPage, 'pageOf' | 'subscribe' | 'failed'>, open: (id: string) => void): ComponentView
  close(): void
  /** The panel could not be drawn after all. It is taken down, and a way to repair it takes its place. */
  failed(reason: ViewFailure): void
  /** The rows that are folded, as this window left them. */
  readonly folded: FoldedRows
}
export interface Registration {
  readonly signal: AbortSignal
  readonly api: Business
  readonly ui: UI
  action(id: string, handler: Run, available?: (tab?: TabRecord) => boolean): void
  view<M extends object>(id: string, mount: Mount<M>, available?: (tab?: TabRecord) => boolean): void
  model(id: string, factory: (context: ModelContext) => Models): void
  tile(id: string, options: Pick<Tile, 'color' | 'same' | 'choices'>): void
  link(id: string, options: Pick<LinkItem, 'color' | 'rule' | 'accepts'>): void
  /** Mark the row of a settings page. The shell also watches About while the settings are closed. */
  mark(id: string, watch: MarkWatcher): void
  onDispose(cleanup: Dispose): void
  /** Given to public built-ins only. */
  readonly surfaces?: Surfaces
}
export type MarkWatcher = (show: (mark: SettingsMark | undefined) => void) => Dispose
/** What is registered at a point now. */
export type Registered = Extension & { readonly plugin: { readonly record: PluginRecord }; readonly mark?: MarkWatcher }
/**
 * For the public built-ins that own a surface of the window and fill it with what others registered. Such a built-in
 * cannot be switched off or replaced, so whatever must always work belongs there.
 */
export interface Surfaces {
  at(point: string): readonly Registered[]
  /** Plugins that should run and do not, as of the last catalogue. They are still known while the backend is away. */
  broken(): readonly PluginRecord[]
  /** Plugins of the user that run and whose interface is on its way. */
  starting(): readonly PluginRecord[]
  /** Start a plugin again that failed in this window. @returns Whether there was one. */
  retry(id: string): boolean
  subscribe(update: () => void): Dispose
  /** Throws if the view cannot be drawn. The plugin keeps running. */
  mount(root: HTMLElement, item: Registered, given: Pick<ViewContext, 'page' | 'settings'>): ComponentView
  /** Cover the window. The layer stays when plugins change. */
  layer(name: string, box: HTMLElement): Layer
}
export interface Layer { readonly signal: AbortSignal; close(): void }
export type Activate = (context: Registration) => void | Dispose
/** A public contribution belongs to the window, independent of the installed view with the same tab kind. */
export type Builtin = { public?: true; manifest: PluginManifest; activate: Activate }
export type Extension = { owner: string; contribution: Contribution; signal: AbortSignal }
export type PluginWindow = ModelEvents & {
  chat?(id: string, root: HTMLElement, signal: AbortSignal, dropped: WeakSet<File>): ChatTabCommands | undefined
  open(request: OpenRequest, destination?: string): string
  notify(message: string): void
  dialog(title: string, mount: (root: HTMLElement) => ComponentView): void
  layer(name: string, box: HTMLElement): Layer
  current(): TabRecord | undefined
}
export type ActionInput = { tab?: TabRecord; destination?: string; input?: Json }
