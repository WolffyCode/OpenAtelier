import { spawn } from 'node:child_process'
import { userInfo } from 'node:os'

type Environment = Readonly<Record<string, string>>
type Account = { homedir: string; shell: string | null }

const agentMarkers = ['CLAUDECODE', 'PASEO_AGENT_ID', 'PASEO_TERMINAL_ID']
const system = new Set(['USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'SSH_AUTH_SOCK', 'LANG'])
const privateNames = new Set([
  'PASEO_NODE_ENV', 'PASEO_DESKTOP_MANAGED', 'PASEO_SUPERVISED', 'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE', 'ESBUILD_BINARY_PATH', 'OA_DATA_ROOT',
])

function inheritedEnvironment(inherited: NodeJS.ProcessEnv, home: string) {
  const agent = agentMarkers.some(name => inherited[name] !== undefined)
  const entries = Object.entries(inherited).filter((entry): entry is [string, string] => {
    const [name, value] = entry
    if (value === undefined) return false
    return agent ? system.has(name) || name.startsWith('LC_') : !privateNames.has(name)
  })
  const env = Object.fromEntries(entries)
  if (agent) env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
  env.HOME = home
  return env
}

function decode(output: string) {
  if (!output.endsWith('\0')) throw new Error('Incomplete login environment')
  const entries = output.slice(0, -1).split('\0').map((pair): [string, string] => {
    const split = pair.indexOf('=')
    if (split < 1) throw new Error('Invalid login environment')
    return [pair.slice(0, split), pair.slice(split + 1)]
  })
  return Object.fromEntries(entries)
}

function login(shell: string, env: Environment): Promise<string> {
  // Login files may write arbitrary amounts of text. Only the environment uses descriptor 3.
  const child = spawn(shell, ['-i', '-l', '-c', 'exec /usr/bin/env -0 >&3'], {
    env, stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  })
  const pipe = child.stdio[3]!
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      pipe.destroy()
      reject(new Error('Login timeout'))
    }, 30_000)
    pipe.on('data', chunk => chunks.push(chunk))
    pipe.once('error', reject)
    child.once('error', reject)
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) return reject(new Error('Login failed'))
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
  })
}

async function resolveEnvironment(inherited: NodeJS.ProcessEnv, account: Account): Promise<Environment> {
  const base = inheritedEnvironment(inherited, account.homedir)
  try {
    const shell = base.SHELL || account.shell || '/bin/zsh'
    const profile = decode(await login(shell, base))
    delete profile.OA_DATA_ROOT
    return Object.freeze({ ...base, ...profile, HOME: account.homedir })
  } catch {
    // Even an error message can contain a credential printed by a startup file.
    console.warn('OpenAtelier: 无法读取登录环境，使用启动时保留的环境。')
    return Object.freeze(base)
  }
}

export function createEnvironmentReader(inherited: NodeJS.ProcessEnv, account: () => Account) {
  let shared: Promise<Environment> | undefined
  return () => shared ??= resolveEnvironment(inherited, account())
}

/** Resolve once on first use. Callers add per-process overrides to their own copy. */
export const getLoginEnvironment = createEnvironmentReader(process.env, userInfo)
