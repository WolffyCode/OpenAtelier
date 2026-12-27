/** How the backend writes providers and hides their keys. `providers/index.ts` exports a function for each type. */
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import type { MutableDaemonConfig, ProviderOverride } from '@openatelier/backend-contract'

/** The calls that read and change Paseo's configuration. */
export type ConfigClient = Pick<DaemonClient, 'getDaemonConfig' | 'patchDaemonConfig' | 'reloadDaemonConfig'>

/**
 * `maskConfig`: replaces every environment value of every provider with `MASKED_ENV`. Whatever carries a configuration out
 * of the backend passes through it.
 */
export type MaskConfig = (config: MutableDaemonConfig) => MutableDaemonConfig

/**
 * `saveProvider`: makes `provider` the whole entry of `id`, so what it leaves out is gone. An environment value given as
 * `MASKED_ENV` keeps the one it has.
 * @returns the new configuration, masked.
 */
export type SaveProvider = (client: ConfigClient, id: string, provider: ProviderOverride) => Promise<MutableDaemonConfig>

/**
 * `removeProvider`: removes the entry of `id`.
 * @returns the new configuration, masked.
 */
export type RemoveProvider = (client: ConfigClient, id: string) => Promise<MutableDaemonConfig>
