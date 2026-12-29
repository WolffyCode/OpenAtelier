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
