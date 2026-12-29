import type { PluginRecord } from '@openatelier/contracts-plugin'
import type { Activate } from './types.ts'

/** Only the authenticated same-origin route can supply a module pinned by its complete installation digest. */
export async function loadModule(record: PluginRecord): Promise<Activate> {
  if (record.kind !== 'user' || !record.enabled || record.state !== 'active' ||
      record.manifest.frontend !== 'frontend.mjs' || !record.grants?.includes('oa:frontend.run') ||
      !record.digest || !/^[0-9a-f]{64}$/.test(record.digest)) throw new Error('Unapproved interface module')
  const module = await import('/oa:wire/' + location.port + '/plugins/' + record.digest + '.mjs')
  if (typeof module.activate !== 'function') throw new Error('Missing activate export')
  return module.activate
}
