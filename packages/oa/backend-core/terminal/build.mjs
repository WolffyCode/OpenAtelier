// Adapted from Paseo c0accf57, packages/server/scripts/build-terminal-worker.mjs (Apache-2.0, see NOTICE).
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { runtimeHash } from './lib/runtime.js'

const output = join(import.meta.dirname, 'lib/terminal-app')
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })
buildSync({
  entryPoints: [join(import.meta.dirname, 'lib/host/worker.js')],
  platform: 'node', target: 'node24', format: 'esm', bundle: true, minify: true,
  external: ['node-pty'], outfile: join(output, 'worker.mjs'),
})

// The JS loader resolves the native binding and the executable relative to its own directory.
const pty = dirname(fileURLToPath(import.meta.resolve('node-pty/package.json')))
const native = `prebuilds/${process.platform}-${process.arch}`
for (const name of [
  'package.json', 'LICENSE', 'lib/index.js', 'lib/unixTerminal.js', 'lib/terminal.js', 'lib/utils.js', 'lib/eventEmitter2.js',
  `${native}/pty.node`, `${native}/spawn-helper`,
]) {
  const destination = join(output, 'node_modules/node-pty', name)
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(join(pty, name), destination)
}
writeFileSync(output + '.sha256', runtimeHash(output) + '\n')
