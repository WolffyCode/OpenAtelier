/** Private supervisor launch settings. Only the desktop shell selects the Node executable. */
import { lstatSync, mkdirSync, readFileSync, realpathSync, type Stats } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { commandDirectory } from './commands.ts'
import { parseObject } from './json.ts'

const directoryMode = 0o700
const otherPermissions = 0o077
const rootFormat = 1
const inheritedKeys = [
  'HOME', 'PATH', 'TMPDIR', 'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
] as const

function requirePrivateOwner(stats: Stats): void {
  const isPrivate = (stats.mode & otherPermissions) === 0 && stats.uid === process.getuid?.()
  if (!isPrivate) {
    throw /* plain-error: Unsafe storage stops the launch, whatever the cause. */ new Error('Private desktop storage required')
  }
}

/** Reject links before reading a channel marker or exposing a path to daemon-control.
 * @param root Absolute canonical data directory supplied by desktop identity.
 * @param channel Active desktop channel from the same identity.
 * @returns Private daemon directory belonging to that channel.
 */
export function preparePaseoHome(root: string, channel: string): string {
  if (!isAbsolute(root) || realpathSync(root) !== root) {
    throw /* plain-error: Unsafe storage stops the launch, whatever the cause. */ new Error('Expected a canonical desktop root')
  }
  requirePrivateOwner(lstatSync(root))
  const marker = join(root, 'oa-root.json')
  const stats = lstatSync(marker)
  if (!stats.isFile() || stats.nlink !== 1) {
    throw /* plain-error: Unsafe storage stops the launch, whatever the cause. */ new Error('Invalid desktop marker')
  }
  requirePrivateOwner(stats)
  const record = parseObject(readFileSync(marker, 'utf8'))
  if (!channel || record?.channel !== channel || record.formatVersion !== rootFormat) {
    throw /* plain-error: Unsafe storage stops the launch, whatever the cause. */ new Error('Desktop identity mismatch')
  }

  const home = join(root, 'paseo')
  const existing = lstatSync(home, { throwIfNoEntry: false })
  if (!existing) {
    mkdirSync(home, { mode: directoryMode })
  }
  const directory = lstatSync(home)
  if (!directory.isDirectory() || realpathSync(home) !== home) {
    throw /* plain-error: Unsafe storage stops the launch, whatever the cause. */ new Error('Invalid private daemon directory')
  }
  requirePrivateOwner(directory)
  return home
}

/** Build a fresh environment so credentials and process overrides cannot cross from Host.
 * @param source Host environment.
 * @param home Verified private directory.
 * @param executable Kind of executable used for the supervisor.
 * @returns Environment for a managed daemon launch.
 */
export function supervisorEnvironment(
  source: NodeJS.ProcessEnv,
  home: string,
  executable: 'node' | 'electron',
): NodeJS.ProcessEnv {
  if (!isAbsolute(home)) {
    throw /* plain-error: Unsafe storage stops the launch, whatever the cause. */ new Error('Expected an absolute private daemon directory')
  }
  const env: NodeJS.ProcessEnv = { PASEO_HOME: home }
  for (const key of inheritedKeys) {
    const value = source[key]
    if (value !== undefined) {
      env[key] = value
    }
  }
  env.PATH = [commandDirectory(home), ...env.PATH === undefined ? [] : [env.PATH]].join(delimiter)
  if (executable === 'electron') {
    env.ELECTRON_RUN_AS_NODE = '1'
  }
  return env
}
