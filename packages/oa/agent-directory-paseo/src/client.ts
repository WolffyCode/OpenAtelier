/** The part of the official daemon client this provider calls, narrowed so tests can stand in without the SDK. */
import type { createHostClient } from '@getpaseo/client/node'

type Official = ReturnType<typeof createHostClient>
type Result<K extends keyof Official> = Official[K] extends (...args: never[]) => Promise<infer T> ? T : never
type Listener = Parameters<Official['subscribe']>[0]

/** One provider entry in a daemon snapshot. */
export type Snapshot = Result<'getProvidersSnapshot'>['entries'][number]

/** Calls this provider makes. The official client satisfies it structurally. */
export interface PaseoClient {
  getProvidersSnapshot(options: { cwd?: string }): Promise<{ readonly entries: readonly Snapshot[] }>
  refreshProvidersSnapshot(options: { cwd?: string; providers: ['claude'] }): Promise<{ readonly acknowledged: boolean }>
  inspectProviderInstallation(provider: 'claude', options: { refresh: true }): Promise<
    Pick<Result<'inspectProviderInstallation'>, 'provider' | 'installation' | 'error'>
  >
  getProviderDiagnostic(provider: 'claude'): Promise<{ readonly diagnostic: string }>
  observeEvents(events: ['providers_snapshot_update'], options: { signal: AbortSignal }): {
    readonly ready: Promise<unknown>
    release(): Promise<void>
  }
  subscribe(listener: Listener): () => void
}
