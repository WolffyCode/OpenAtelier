/** Owned by the settings host. The public plugin client never exposes these methods. */
import type { PluginCatalog, PluginRecord } from '@openatelier/contracts-plugin'
import type { PluginStream } from './plugins.ts'
import type { publicError } from './errors.ts'

/** Source discovery is optional. A damaged authorization registry disables writes. */
export type ManagementCatalog = PluginCatalog & { settingsIssue?: 'source' | 'registry' }

export interface PluginManagement {
  /** Read public descriptions of official, installed and staged plugins. */
  catalog(): Promise<ManagementCatalog>
  /** Validate the exact chosen files in memory. Does not persist, grant or execute anything. */
  inspect(bundle: Record<string, string>): Promise<PluginRecord>
  /** Initial snapshot and revisions after every committed management operation. */
  changes(): PluginStream<ManagementCatalog>
  /**
   * Hears each time the connection is lost and retried. Until changes() delivers the next snapshot, nothing can be managed.
   * @returns Stop listening.
   */
  onInterrupted(listener: () => void): () => void
  /** Commit the reviewed action only if the revision and the current host interaction still match. */
  apply(event: Event, id: string, input: unknown, revision: number): Promise<ManagementCatalog>
}

export const managementWire = Object.freeze({
  open: 'oa:management.open',
  ready: 'oa:management.ready',
  list: 'oa:management.list',
  inspect: 'oa:management.inspect',
  preview: 'oa:management.preview',
  apply: 'oa:management.apply',
  change: 'oa:management.change',
  reply: 'oa:management.reply',
})
export type ManagementRequest =
  | { type: typeof managementWire.open; ticket: string }
  | { type: typeof managementWire.list; key: number }
  | { type: typeof managementWire.inspect; key: number; bundle: Record<string, string> }
  | { type: typeof managementWire.apply; key: number; id: string; input: unknown; revision: number }
export type ManagementFrame =
  | { type: typeof managementWire.ready; resume: string }
  | { type: typeof managementWire.change; value: ManagementCatalog }
  | { type: typeof managementWire.preview; key: number; record: PluginRecord }
  | { type: typeof managementWire.reply; key: number; value: ManagementCatalog }
  | { type: typeof managementWire.reply; key: number; error: ReturnType<typeof publicError> }
