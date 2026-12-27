import { fileURLToPath } from 'node:url'

/** Build both private aliases from the same deployment as the backend.
 * @param root Channel data root to pass only to the CLI process.
 * @returns Launch instructions for the kernel's command directory.
 */
export function oaCommands(root: string) {
  const manifest = import.meta.resolve('@openatelier/backend/package.json')
  const entry = fileURLToPath(new URL('../oa-cli/lib/types/bin.js', manifest))
  const launch = {
    command: process.execPath,
    args: [entry],
    env: { OA_DATA_ROOT: root, ELECTRON_RUN_AS_NODE: '1' },
  }
  return { oa: launch, paseo: launch }
}
