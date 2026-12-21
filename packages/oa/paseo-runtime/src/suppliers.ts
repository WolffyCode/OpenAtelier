/** The plugin inside the private daemon that gives an agent another connection's environment (`plugin/`). */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { supplierPlugin } from './supplier-names.ts'

/** Shipped beside the built package as well as beside its source. */
const shipped = join(import.meta.dirname, '..', 'plugin')
const directoryMode = 0o700
const fileMode = 0o600

/** @param home Private daemon directory.
 * @returns Where the daemon finds the plugin there.
 */
export function pluginDirectory(home: string): string {
  return join(home, 'oa-plugins', supplierPlugin)
}

/** The daemon has the plugin compiled by a program of its own, which cannot read the application's archive. A copy in
 * the daemon's directory can be read, and its place stays the same when the application moves or is updated.
 * @param home Private daemon directory, while no daemon runs in it.
 */
export function installPlugin(home: string): void {
  const directory = pluginDirectory(home)
  // Nothing of an earlier release may stay behind.
  rmSync(directory, { recursive: true, force: true })
  mkdirSync(directory, { recursive: true, mode: directoryMode })
  for (const name of readdirSync(shipped)) {
    writeFileSync(join(directory, name), readFileSync(join(shipped, name)), { mode: fileMode })
  }
}
