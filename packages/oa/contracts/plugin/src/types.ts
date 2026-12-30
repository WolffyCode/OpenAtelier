import type { PluginIcon } from './appearance.ts'

/** A plugin descriptor is data, never an executable object or a host-assigned identity. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Schema = {
  type: 'string' | 'boolean' | 'integer' | 'number' | 'object' | 'array' | 'null'
  enum?: (string | number | boolean | null)[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  description?: string
  nullable?: boolean
  format?: 'catalog'
}
type ApiBase = {
  id: string
  summary: string
  permission: string
  command?: string[]
}
export type LocalApi = ApiBase & {
  input: Schema
  output: Schema
  type: 'call' | 'subscribe' | 'duplex'
}
export type DirectApi = ApiBase & { method: string; type: 'call' | 'subscribe' }
export type ApiDeclaration = LocalApi | DirectApi
export type Contribution = {
  kind: 'action' | 'model' | 'view' | 'menu' | 'button' | 'shortcut' | 'tab' | 'panel' | 'tile' | 'slot'
    | 'search' | 'link' | 'settings' | 'bar' | 'command'
  id: string
  point: string
  label?: string
  icon?: string
  action?: string
  priority?: number
  key?: string
  api?: string
  text?: string
  payload?: Json
  when?: 'always' | 'active' | 'draft' | 'ready' | 'selection'
  /** The rest is for settings pages only. A page of the user belongs to the components and cannot ask for another group. */
  group?: SettingsGroup
  /** Pages in the same group are listed by this, lowest first. 0 when left out. */
  order?: number
  /** The page has nothing of its own: opening it opens the first page under it. */
  opensFirstChild?: boolean
  pages?: SettingsSubPage[]
  rows?: SettingsRowWords[]
}
/** In the order they are listed. A group without a page is not shown. */
export type SettingsGroup = 'system' | 'components' | 'host'
/** One row of a settings page, for the search. The page gives the row the same anchor. */
export type SettingsRowWords = { anchor: string; words: string[] }
/** A page under another one. */
export type SettingsSubPage = {
  id: string
  label: string
  /** The page over it leads to it, and so does the search. The tree does not list it and keeps the page over it current. */
  isUnlisted?: boolean
  /** One side of the page over it, which its content switches between. The path over it ends there. */
  isTab?: boolean
  rows?: SettingsRowWords[]
}
export type PointDeclaration = {
  id: string
  kind: 'action' | 'view' | 'model' | 'slot'
  mode: 'first' | 'all' | 'sequence'
  replaceable: boolean
}
export type PluginManifest = {
  id: string
  name: string
  version: string
  icon?: PluginIcon
  description?: string
  author?: string
  /** Public HTTPS source page. */
  source?: string
  category?: string
  permissions: string[]
  apis: ApiDeclaration[]
  backend?: string
  frontend?: string
  contributes: Contribution[]
  requires?: string[]
  points?: PointDeclaration[]
}
export type PluginRecord = {
  manifest: PluginManifest
  kind: 'public' | 'official' | 'user'
  state: 'available' | 'active' | 'disabled' | 'stopped' | 'failed'
  enabled: boolean
  priority: number
  /** Time reported by the source of this version. Never inferred from the installation time. */
  publishedAt?: string
  /** Only a source with actual download statistics supplies this. */
  downloads?: { total: number; countedAt: string }
  /** Same-origin image served by the authenticated gateway. */
  preview?: string
  /** Source name and release history are catalog data, never plugin declarations. */
  listName?: string
  releases?: { version: string; publishedAt?: string; notes: string[] }[]
  digest?: string
  grants?: string[]
  error?: string
}
export type PluginCatalog = {
  revision: number
  plugins: PluginRecord[]
  apis: ApiDeclaration[]
  preferences: Record<string,string>
}
export type ApiInput = { id:string; input:Json }
