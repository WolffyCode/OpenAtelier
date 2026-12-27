import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Build both private aliases from the installed command package.
 * @param root Channel data root to pass only to the CLI process.
 * @param manifest Manifest URL of a staged package. Defaults to the backend's installed dependency.
 * @returns Launch instructions for the kernel's command directory.
 */
export function oaCommands(root: string, manifest?: string) {
  const missing = 'Missing OpenAtelier command entry: @openatelier/oa-cli/lib/types/bin.js'
  let entry: string
  try {
    const base = manifest ?? import.meta.resolve('@openatelier/oa-cli/package.json')
    entry = fileURLToPath(new URL('./lib/types/bin.js', base))
  } catch (error) {
    throw /* plain-error: A broken installation must fail before the supervisor starts. */ new Error(missing, { cause: error })
  }
  if (!statSync(entry, { throwIfNoEntry: false })?.isFile()) {
    throw /* plain-error: The command entry is required in the desktop payload. */ new Error(missing)
  }
  const launch = {
    command: process.execPath,
    args: [entry],
    env: { OA_DATA_ROOT: root, ELECTRON_RUN_AS_NODE: '1' },
  }
  return { oa: launch, paseo: launch }
}
