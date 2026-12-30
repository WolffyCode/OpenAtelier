import { spawn } from 'node:child_process'
import { basename } from 'node:path'
import { closeFailedSession } from './session.ts'
import { userInfo } from 'node:os'

type Environment = Readonly<Record<string, string>>
type Account = { homedir: string; shell: string | null }

const agentMarkers = ['CLAUDECODE', 'PASEO_AGENT_ID', 'PASEO_TERMINAL_ID']
const system = new Set(['USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'SSH_AUTH_SOCK', 'LANG'])
const privateNames = new Set([
  'PASEO_NODE_ENV', 'PASEO_DESKTOP_MANAGED', 'PASEO_SUPERVISED', 'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE', 'ESBUILD_BINARY_PATH', 'OA_DATA_ROOT',
])

function inheritedEnvironment(inherited: NodeJS.ProcessEnv) {
  const agent = agentMarkers.some(name => inherited[name] !== undefined)
  const entries = Object.entries(inherited).filter((entry): entry is [string, string] => {
    const [name, value] = entry
    if (value === undefined) return false
    return agent ? system.has(name) || name.startsWith('LC_') : !privateNames.has(name)
  })
  const env = Object.fromEntries(entries)
  if (agent) env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
  if (inherited.HOME !== undefined) env.HOME = inherited.HOME
  return env
}

function command(shell: string, marker: string, executable: string) {
  const name = basename(shell)
  const node = `'${executable.replaceAll("'", "'\\''")}'`
  const print = `${node} -p '"${marker}" + JSON.stringify(process.env) + "${marker}"'`
  if (name === 'csh' || name === 'tcsh') return { argv0: '-' + name, args: ['-ic', print] }
  if (/^(pwsh|powershell)(-preview)?$/.test(name)) {
    return { args: ['-Login', '-Command', `& ${node} -p '''${marker}'' + JSON.stringify(process.env) + ''${marker}'''`] }
  }
  if (name === 'xonsh') {
    return { args: ['-i', '-l', '-c', `import os,json; print("${marker}" + json.dumps(dict(os.environ)) + "${marker}")`] }
  }
  return { args: ['-i', '-l', '-c', name === 'nu' ? '^' + print : print] }
}

/** Ignore banner text, even when either delimiter spans several pipe reads. */
function capture(marker: string) {
  const start = marker + '{'
  const end = '}' + marker
  let collecting = false
  let buffer = ''
  return (chunk: string) => {
    buffer += chunk
    if (!collecting) {
      const index = buffer.indexOf(start)
      if (index < 0) {
        buffer = buffer.slice(1 - start.length)
        return
      }
      collecting = true
      buffer = buffer.slice(index + marker.length)
    }
    const index = buffer.indexOf(end)
    if (index >= 0) return buffer.slice(0, index + 1)
  }
}

async function login(shell: string, env: Environment, node: string): Promise<Record<string, string>> {
  const marker = crypto.randomUUID()
  const { args, argv0 } = command(shell, marker, node)
  const child = spawn(shell, args, { argv0, detached: true, env, stdio: ['ignore', 'pipe', 'ignore'] })
  const output = Promise.withResolvers<string>()
  const collect = capture(marker)
  child.stdout.setEncoding('utf8')
  function read(chunk: string) {
    const data = collect(chunk)
    if (!data) return
    child.stdout.off('data', read)
    output.resolve(data)
  }
  child.stdout.on('data', read)
  child.stdout.once('error', output.reject)
  child.stdout.once('end', () => output.reject(new Error('Missing login environment')))
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', resolve)
    child.once('error', () => resolve(null))
  })
  const successful = exited.then((code) => {
    if (code !== 0) throw new Error('Login failed')
  })
  const timeout = Promise.withResolvers<never>()
  const timer = setTimeout(() => timeout.reject(new Error('Login timeout')), 30_000)
  try {
    // A successful login may leave an agent holding stdout open. Wait for the marker and exit, not EOF.
    const [data] = await Promise.race([Promise.all([output.promise, successful]), timeout.promise])
    const profile = JSON.parse(data)
    // A background writer must neither get SIGPIPE nor keep the application alive.
    child.stdout.resume()
    process.unref(child.stdout)
    return profile
  } catch (error) {
    child.stdout.destroy()
    if (child.pid) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await exited
      await closeFailedSession(child.pid)
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

async function resolveEnvironment(
  inherited: NodeJS.ProcessEnv, account: () => Account, required = false, node = process.execPath,
): Promise<Environment> {
  const base = inheritedEnvironment(inherited)
  try {
    const user = base.HOME === undefined || !base.SHELL ? account() : undefined
    const home = base.HOME ?? user!.homedir
    base.HOME = home
    const shell = base.SHELL || user?.shell || '/bin/zsh'
    const profile = await login(shell, base, node)
    delete profile.OA_DATA_ROOT
    return Object.freeze({ ...base, ...profile, HOME: home })
  } catch {
    // Even an error message can contain a credential printed by a startup file.
    if (required) throw new Error('Login failed')
    console.warn('OpenAtelier: 无法读取登录环境，使用启动时保留的环境。')
    return Object.freeze(base)
  }
}

export function createEnvironmentReader(inherited: NodeJS.ProcessEnv, account: () => Account) {
  let shared: Promise<Environment> | undefined
  let home = inherited.HOME
  return (node?: string | null) => {
    if (node === null) return Promise.resolve(Object.freeze(inheritedEnvironment(inherited)))
    if (home !== inherited.HOME) {
      home = inherited.HOME
      shared = undefined
    }
    return shared ??= resolveEnvironment(inherited, account, false, node)
  }
}

/** Only a pending service replacement needs an uncached, successful login. */
export function freshLoginEnvironment(node?: string) {
  return resolveEnvironment(process.env, userInfo, true, node)
}

/** Resolve once on first use. Callers add per-process overrides to their own copy. */
export const getLoginEnvironment = createEnvironmentReader(process.env, userInfo)
