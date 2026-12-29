import type { AgentHistory, Backend, Bootstrap, PluginClient, PublicError } from '@openatelier/contracts-backend'
import type { Contribution, Json, PluginManifest } from '@openatelier/contracts-plugin'
import type { ComponentEvents, ComponentView, LinkItem, TabRecord, Tile } from '@openatelier/frontend-canvas'
import type { element, icon, menu, toast, confirm } from '@openatelier/frontend-ui-base'

/** A model can follow a shared connection without taking ownership of the transport. */
export interface AttachedModel {
  connect(backend: Backend, ended?: AbortSignal): Promise<void>
  reportConnectionFailure(error: PublicError): void
  refresh(): Promise<void>
  refreshProviders(): Promise<void>
  getSnapshot(): { bootstrap: Bootstrap | null; provider: string | null; target: unknown; error: PublicError | null }
}
export interface PluginConnection {
  add(model: AttachedModel): () => void
  reconnect(): void
}
export interface ModelEvents {
  close(ids: ReadonlySet<string>): void
  patch(ids: ReadonlySet<string>, patch: Partial<TabRecord>): void
  status(ids: ReadonlySet<string>, title: string, status: string): void
}
/** One pool per registered model. View replacement does not stop or reconnect it. */
export interface Models {
  readonly exposed: readonly string[]
  unfinished?(tab: TabRecord): readonly string[]
  reconcile(tabs: TabRecord[]): void
  model(tab: TabRecord): object | undefined
  openChild?(parent: TabRecord, child: AgentHistory['agents'][number]): boolean
  observe?(tab: TabRecord, events: ComponentEvents): () => void
  dispose(): void
}

export type Dispose = () => void
/** The host binds the caller identity, never the plugin. */
export interface Business {
  invoke(id: string, input: unknown): ReturnType<PluginClient['invoke']>
  subscribe(id: string, input?: unknown): ReturnType<PluginClient['subscribe']>
  connect(id: string, input?: unknown): ReturnType<PluginClient['connect']>
}
export type UI = { element: typeof element; icon: typeof icon; menu: typeof menu; toast: typeof toast; confirm: typeof confirm }
export interface OpenRequest {
  kind: string
  id?: string
  beside?: string
  state?: Json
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
export interface ViewContext<M extends object = object> extends Context {
  closeSelf(): void
  readonly root: HTMLElement
  readonly model?: M
  reconnect(): void
  read(scroll?: number): void
  openLinked(point: string, kind: string): void
}
export type Mount<M extends object = object> = (context: ViewContext<M>) => ComponentView | Dispose | void
export type Run = (context: Context) => unknown
export interface Registration {
  readonly signal: AbortSignal
  readonly api: Business
  readonly ui: UI
  action(id: string, handler: Run, available?: (tab?: TabRecord) => boolean): void
  view<M extends object>(id: string, mount: Mount<M>, available?: (tab?: TabRecord) => boolean): void
  model(id: string, factory: (connection: PluginConnection, events: ModelEvents) => Models): void
  tile(id: string, options: Pick<Tile, 'color' | 'same'>): void
  link(id: string, options: Pick<LinkItem, 'color' | 'rule' | 'accepts'>): void
  onDispose(cleanup: Dispose): void
}
export type Activate = (context: Registration) => void | Dispose
export type Builtin = { manifest: PluginManifest; activate: Activate }
export type Extension = { owner: string; contribution: Contribution; signal: AbortSignal }
export type PluginWindow = ModelEvents & {
  open(request: OpenRequest, destination?: string): string
  notify(message: string): void
  publish?(id: string, title: string, message: string): void
  dialog(title: string, mount: (root: HTMLElement) => ComponentView): void
  current(): TabRecord | undefined
}
export type ActionInput = { tab?: TabRecord; destination?: string; input?: Json }
