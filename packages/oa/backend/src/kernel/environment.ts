/** The desktop Host already inherits the user's login shell. */
import { delimiter, isAbsolute, join } from 'node:path'
import { commandDirectory } from './commands.ts'

/**
 * `startDaemonInstance` applies the official daemonLaunchEnvironment in managed mode.
 * @param source Login environment inherited by the Host.
 * @param home Private daemon directory.
 * @param executable Whether the supervisor needs Electron's Node mode.
 * @returns Launch fields for daemon-control, without the Host's own settings.
 */
export function supervisorLaunch(source: NodeJS.ProcessEnv, home: string, executable: 'node' | 'electron') {
  if (!isAbsolute(home)) {
    throw /* plain-error: No launch is safe without a private home. */ new TypeError('Expected an absolute private daemon directory')
  }
  const login = Object.entries(source).filter(([key]) => !key.startsWith('OA_') && !key.startsWith('DSH_'))
  const env: NodeJS.ProcessEnv = Object.fromEntries(login)
  const bin = commandDirectory(home)
  env.PASEO_CLI = join(bin, 'paseo')
  env.PATH = env.PATH ? `${bin}${delimiter}${env.PATH}` : bin
  if (executable === 'electron') env.ELECTRON_RUN_AS_NODE = '1'
  return { home, env, mode: 'managed' as const }
}
