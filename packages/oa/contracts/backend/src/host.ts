/** Process boundary between the private manager and the service hosting approved modules. */
import type { Json, PluginManifest } from '@openatelier/contracts-plugin'
import type { PluginStream } from './plugins.ts'

export interface PluginEndpoint {
  invoke(id: string, input?: Json): Promise<Json | undefined>
  subscribe(id: string, input?: Json): PluginStream<Json>
}

export interface PluginProcess extends PluginEndpoint {
  /** Stop accepting work and await termination of the owned child. */
  close(): Promise<void>
}

export interface PluginLaunch {
  manifest: PluginManifest
  source: string
  /** Bound by the manager to this process generation and its grants. */
  service: PluginEndpoint
  failed(reason: 'crash' | 'timeout' | 'invalid'): void
}

export type PluginLauncher = (options: PluginLaunch) => Promise<PluginProcess>
