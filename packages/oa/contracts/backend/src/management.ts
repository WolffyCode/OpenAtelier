/** Owned by the settings host. The public plugin client never exposes these methods. */
import type { PluginCatalog } from '@openatelier/contracts-plugin'
import type { PluginStream } from './plugins.ts'
import type { PublicError } from './errors.ts'

export interface PluginManagement {
  /** Read public descriptions of official, installed and staged plugins. */
  catalog(): Promise<PluginCatalog>
  /** Initial snapshot and revisions after every committed management operation. */
  changes(): PluginStream<PluginCatalog>
  /** Commit the reviewed action only if the revision and the current host interaction still match. */
  apply(event: Event, id: string, input: unknown, revision: number): Promise<PluginCatalog>
}

export const managementWire = Object.freeze({
  open: 'oa:management.open',
  ready: 'oa:management.ready',
  list: 'oa:management.list',
  apply: 'oa:management.apply',
  change: 'oa:management.change',
  reply: 'oa:management.reply',
})
export type ManagementRequest =
  | { type: typeof managementWire.open; ticket: string }
  | { type: typeof managementWire.list; key: number }
  | { type: typeof managementWire.apply; key: number; id: string; input: unknown; revision: number }
export type ManagementFrame =
  | { type: typeof managementWire.ready; resume: string }
  | { type: typeof managementWire.change; value: PluginCatalog }
  | { type: typeof managementWire.reply; key: number; value: PluginCatalog }
  | { type: typeof managementWire.reply; key: number; error: PublicError }
