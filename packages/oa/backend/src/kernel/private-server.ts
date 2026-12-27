/** The web deployment uses the same server files as the desktop package. */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

/** The sole built-in approved for this deployment. */
export const approvedPlugin = 'worktree-include'
const bundled = join('dist', 'server', 'builtin-plugins')

/**
 * Keep only the approved built-in without editing the published package.
 * @param entry Verified supervisor script.
 * @param version Installed Paseo release.
 * @param root Private data root of the channel.
 * @returns Supervisor to launch with the original server's dependencies.
 */
export function privateSupervisor(entry: string, version: string, root: string): string {
  // The packaged server resolves its built-ins next to the archive, not inside it.
  if (entry.includes(`${sep}app.asar${sep}`)) return entry
  const installed = resolve(dirname(entry), '../..')
  const plugins = join(installed, bundled)
  const names = readdirSync(plugins)
  if (names.length === 1 && names[0] === approvedPlugin) return entry
  const cache = join(root, 'oa', 'servers')
  mkdirSync(cache, { recursive: true, mode: 0o700 })
  const key = createHash('sha256').update(installed).update('\0').update(version).update(approvedPlugin).digest('hex')
  const target = join(cache, key)
  const script = join(target, 'server', relative(installed, entry))
  if (!existsSync(target)) {
    const stage = mkdtempSync(join(cache, '.preparing-'))
    try {
      cpSync(installed, join(stage, 'server'), {
        recursive: true,
        filter: source => dirname(source) !== plugins || basename(source) === approvedPlugin,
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
  const kept = readdirSync(join(target, 'server', bundled))
  if (realpathSync(script) !== script || kept.length !== 1 || kept[0] !== approvedPlugin) {
    throw /* plain-error: A damaged private installation must not run. */ new Error('Unexpected private server files')
  }
  return script
}
