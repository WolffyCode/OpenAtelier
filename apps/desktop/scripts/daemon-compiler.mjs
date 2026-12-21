/** The private daemon's compiler, outside the archive. */
import { constants } from 'node:fs'
import { access, chmod, copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const executableMode = 0o755

/**
 * The daemon compiles the plugin that hands connections their keys, and does not run without it. A program cannot be
 * started from inside the archive, so the daemon looks for esbuild in the unpacked `node_modules` of the application
 * itself (paseo 0.22.2 server/plugins/compiler-esbuild), where the runtime's own copy under `dsh/` is not found.
 * @param {string} runtime - Prepared dsh directory.
 * @param {string} resourcesDir - Assembled application resources directory.
 * @param {{ platform: string, arch: string }} target - Platform the application is built for.
 * @returns {Promise<string>} The program placed there.
 */
export async function placeDaemonCompiler(runtime, resourcesDir, { platform, arch }) {
  // The daemon's own esbuild: another version of the runtime's would refuse to talk to its library.
  const daemon = createRequire(join(runtime, 'node_modules/@getpaseo/server/package.json'))
  const library = createRequire(daemon.resolve('esbuild/package.json'))
  const name = `@esbuild/${platform}-${arch}`
  const program = platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild'
  const source = join(dirname(library.resolve(`${name}/package.json`)), program)
  const destination = join(resourcesDir, 'app.asar.unpacked/node_modules', name, program)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(source, destination, constants.COPYFILE_EXCL)
  await chmod(destination, executableMode)
  await access(destination, constants.X_OK)
  return destination
}
