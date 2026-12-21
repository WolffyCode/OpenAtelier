/** The plugin inside the private daemon that gives an agent another connection's environment (`plugin/`). */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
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
  const parent = lstatSync(dirname(directory), { throwIfNoEntry: false })
  if (parent && !parent.isDirectory()) {
    throw /* plain-error: Unsafe storage stops the launch, whatever the cause. */ new Error('Invalid plugin directory')
  }
  // Nothing of an earlier release may stay behind.
  rmSync(directory, { recursive: true, force: true })
  mkdirSync(directory, { recursive: true, mode: directoryMode })
  for (const name of readdirSync(shipped)) {
    writeFileSync(join(directory, name), readFileSync(join(shipped, name)), { mode: fileMode })
  }
}

/** The plugin holds the keys of every connection, so a daemon is only used when its copy is the shipped one.
 * @param home Private daemon directory.
 * @returns Whether the copy is as it was made.
 */
export function isPluginIntact(home: string): boolean {
  const directory = pluginDirectory(home)
  if (!existsSync(directory)) {
    return false
  }
  const names = readdirSync(shipped)
  const files = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isFile()).map(({ name }) => name)
  const isSame = (name: string) => readFileSync(join(directory, name)).equals(readFileSync(join(shipped, name)))
  return readdirSync(directory).length === files.length && isDeepStrictEqual(files.sort(), names.sort()) && names.every(isSame)
}
