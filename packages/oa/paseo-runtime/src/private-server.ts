/** The web deployment uses the same server files as the desktop package. */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const bundled = join('dist', 'server', 'builtin-plugins')

/**
 * Publish the plugin-free server once per installation and release. Desktop already omits the plugins.
 * @param entry Verified supervisor script.
 * @param version Installed Paseo release.
 * @param root Private data root of the channel.
 * @returns Supervisor to launch with the original server's dependencies.
 */
export function privateSupervisor(entry: string, version: string, root: string): string {
  const installed = resolve(dirname(entry), '../..')
  if (!existsSync(join(installed, bundled))) return entry
  const cache = join(root, 'oa', 'servers')
  mkdirSync(cache, { recursive: true, mode: 0o700 })
  const key = createHash('sha256').update(installed).update('\0').update(version).digest('hex')
  const target = join(cache, key)
  const script = join(target, 'server', relative(installed, entry))
  if (!existsSync(target)) {
    const stage = mkdtempSync(join(cache, '.preparing-'))
    try {
      cpSync(installed, join(stage, 'server'), {
        recursive: true, filter: source => relative(installed, source) !== bundled,
      })
      symlinkSync(resolve(installed, '../..'), join(stage, 'node_modules'), 'junction')
      try {
        renameSync(stage, target)
      } catch (error) {
        // A second Host may already have published this installation.
        if (!existsSync(target)) throw error
      }
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  if (realpathSync(script) !== join(realpathSync(root), relative(root, script)) || existsSync(join(target, 'server', bundled))) {
    throw /* plain-error: A damaged private installation must not run. */ new Error('Unexpected private server files')
  }
  return script
}
