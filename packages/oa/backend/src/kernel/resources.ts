/** Files required by the managed server, relative to its published package. */
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseObject } from './json.ts'

const serverPackage = '@getpaseo/server'
const release = '0.22.4'
const control = 'dist/server/server/daemon-instance.js'
const supervisor = 'dist/scripts/supervisor-entrypoint.js'
const launchFiles = [
  supervisor,
  'dist/scripts/supervisor.js',
  'dist/src/server/daemon-instance.js',
  'dist/server/server/daemon-worker.js',
  'dist/server/terminal-worker/terminal-worker.mjs',
  'dist/server/terminal-worker/shell-integration/zsh/.zshenv',
  'dist/server/terminal-worker/shell-integration/zsh/paseo-integration.zsh',
]

function checkFile(path: string): void {
  if (realpathSync(path) !== path || !lstatSync(path).isFile()) {
    throw /* plain-error: A broken deployment fails loud at load. */ new Error('Expected a regular file inside the server package')
  }
}

/** The installation this package was loaded from, so a Paseo found anywhere above it is never launched.
 * @param directory Real directory of this package.
 * @returns The directory that holds the `node_modules` with this package, or the repository when it runs from source.
 */
export function ownDeployment(directory: string = realpathSync(import.meta.dirname)): string {
  const packages = directory.lastIndexOf(`${sep}node_modules${sep}`)
  if (packages >= 0) {
    return directory.slice(0, packages)
  }
  // The source lives one level below src; the bundle runs from lib.
  if (directory.endsWith(`${sep}kernel`)) return resolve(directory, '../../../../..')
  return resolve(directory, '../../../..')
}

/** Locate the supervisor from the public daemon-control module before loading it.
 * @param deploymentRoot Absolute root of the current installation.
 * @param controlUrl Resolved file URL of the daemon-control export.
 * @returns Verified server version and supervisor script.
 */
export function serverResources(
  deploymentRoot: string,
  controlUrl = import.meta.resolve('@getpaseo/server/daemon-control'),
): { version: string; supervisor: string } {
  if (!isAbsolute(deploymentRoot)) {
    throw /* plain-error: A broken deployment fails loud at load. */ new Error('Expected an absolute installation root')
  }
  const entry = fileURLToPath(controlUrl)
  const root = entry.slice(0, -control.length - sep.length)
  const deployment = realpathSync(deploymentRoot)
  if (!root.startsWith(deployment + sep) || entry !== join(root, control)) {
    throw /* plain-error: A broken deployment fails loud at load. */ new Error('Unexpected daemon-control location')
  }
  const manifest = join(root, 'package.json')
  checkFile(manifest)
  const metadata = parseObject(readFileSync(manifest, 'utf8'))
  if (metadata?.name !== serverPackage || metadata.version !== release) {
    throw /* plain-error: A broken deployment fails loud at load. */ new Error('Unexpected Paseo release')
  }
  checkFile(entry)
  for (const file of launchFiles) {
    checkFile(join(root, file))
  }
  return { version: release, supervisor: join(root, supervisor) }
}
