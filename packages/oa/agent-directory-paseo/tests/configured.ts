/** What a user configures, as the Loader would hand it to an agent's plugin, and changing it while the agent runs. */
import { createVolatile, updateVolatile } from '@deepseek-ai/cosmokit'
import type { Context } from '@deepseek-ai/cordis'
import {
  type Configured, configured, type ConnectionConfig, Connections, type ConnectionsConfig, type OwnAccountConfig, type PlaceConfig,
} from '../src/connections.ts'

/** The parts of a configuration a test writes. */
export interface Written {
  suppliers?: readonly unknown[]
  official?: OwnAccountConfig
  defaultSupplier?: string
  place?: PlaceConfig
}

/** @param written What is configured at first.
 * @returns The configuration, a context that tells of changes, and what makes one.
 */
export function configuration<Config extends ConnectionConfig>(written: Written = {}) {
  const listeners = new Set<() => void>()
  const all = ({ suppliers = [], official = {}, defaultSupplier, place = {} }: Written) => ({
    suppliers: createVolatile(suppliers), official: createVolatile(official), defaultSupplier: createVolatile(defaultSupplier),
    place: createVolatile(place),
  })
  const config = all(written)
  const tell = () => { listeners.forEach((listener) => { listener() }) }
  const ctx: Pick<Context, 'on'> = {
    on: (_event: string, listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as never
  const given: ConnectionsConfig<Config> = config as never
  return {
    config: given, ctx,
    change(next: Written) {
      const now = all(next)
      updateVolatile(config.suppliers, now.suppliers)
      updateVolatile(config.official, now.official)
      updateVolatile(config.defaultSupplier, now.defaultSupplier)
      updateVolatile(config.place, now.place)
      tell()
    },
    /** A stored key changed. */
    tell,
    listeners,
  }
}

/** @param connections The connections, none when left out.
 * @returns What a user configured who changes nothing.
 */
export function standing<Config extends ConnectionConfig>(
  connections: Connections<Config> = new Connections<Config>(
    () => [], written => written as Config, () => ({ environment: () => Promise.resolve({}) }),
  ),
): Configured<Config> {
  const { ctx, config } = configuration<Config>()
  return configured(ctx, config, connections, { resolve: () => Promise.resolve(undefined) })
}
