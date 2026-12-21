import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { unpackedEsbuildBinaryFromPackageDir } from '../../../packages/oa/paseo-runtime/node_modules/@getpaseo/server/dist/server/server/plugins/compiler-esbuild.js'
import { placeDaemonCompiler } from '../scripts/daemon-compiler.mjs'

const target = { platform: 'darwin', arch: 'arm64' } as const

function place(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** A runtime whose shared esbuild is another version than the daemon's own. */
function runtime() {
  const root = mkdtempSync(join(tmpdir(), 'daemon-compiler-'))
  const server = 'node_modules/@getpaseo/server'
  place(join(root, server, 'package.json'), '{}')
  for (const [directory, version] of [['node_modules', 'shared'], [`${server}/node_modules`, 'daemon']] as const) {
    place(join(root, directory, 'esbuild/package.json'), '{}')
    place(join(root, directory, '@esbuild/darwin-arm64/package.json'), '{}')
    place(join(root, directory, '@esbuild/darwin-arm64/bin/esbuild'), `#!/bin/sh\necho ${version}\n`)
  }
  return root
}

describe('the private daemon compiler', () => {
  it('is the daemon\'s own version, runnable, and where the daemon looks for it', async () => {
    const root = runtime()
    const resources = join(root, 'Resources')
    const placed = await placeDaemonCompiler(root, resources, target)
    const library = join(resources, 'app.asar/dsh/node_modules/esbuild')
    expect(placed).toBe(unpackedEsbuildBinaryFromPackageDir(library, target.platform, target.arch))
    expect(execFileSync(placed, { encoding: 'utf8' })).toBe('daemon\n')
  })

  it('fails the package when the runtime has none for the platform', async () => {
    const root = runtime()
    await expect(placeDaemonCompiler(root, join(root, 'Resources'), { platform: 'win32', arch: 'x64' })).rejects.toThrow(/esbuild/u)
  })

  it('runs in the hook before signing', () => {
    const config = readFileSync(new URL('../scripts/electron-builder-config.mjs', import.meta.url), 'utf8')
    const hook = config.slice(config.indexOf('afterPack:'), config.indexOf('afterSign:'))
    expect(hook).toContain('placeDaemonCompiler(')
  })
})
