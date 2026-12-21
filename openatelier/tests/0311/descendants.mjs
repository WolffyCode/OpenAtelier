/** Track the actual Node launch, including callers that replace env or execArgv. */
import childProcess from 'node:child_process'
import threads from 'node:worker_threads'
import { randomUUID } from 'node:crypto'
import { appendFileSync, realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'

const key = 'OA_TEST_NETWORK'
const guard = new URL('./guard.mjs', import.meta.url).href
const node = realpathSync(process.execPath)

/** @param settings Current run and process identity.
 * @param report Process-local evidence recorder.
 */
export function observeChildren(settings, report) {
  function plan(file, args, shell) {
    if (shell || !isAbsolute(file) || realpathSync.native(file) !== node) {
      report('uncovered')
      throw new Error('Unmonitored process launch')
    }
    const marker = args.indexOf(settings.fixture)
    const role = marker < 0 ? 'node' : args[marker + 1]
    const generation = marker < 0 ? settings.generation : Number(args[marker + 2])
    const omit = settings.scenario === 'omit' && role === 'worker' && generation === 2
    const child = { ...settings, role, generation, parent: process.pid, launch: randomUUID() }
    const argv = omit ? args : ['--import', guard, ...args]
    report('launch', { child: child.launch })
    return { child, argv }
  }

  function record(child, pid, event, thread = 0) {
    const { launch, role, generation, run, parent, journal } = child
    const entry = { event, launch, role, generation, run, pid, parent, thread, time: Date.now() }
    appendFileSync(journal, JSON.stringify(entry) + '\n', { mode: 0o600 })
  }

  threads.Worker = class MonitoredWorker extends threads.Worker {
    constructor(filename, options = {}) {
      if (options.eval || options.env === threads.SHARE_ENV) {
        report('uncovered')
        throw new Error('Unmonitored worker')
      }
      const launch = randomUUID()
      const child = { ...settings, role: 'thread', parent: process.pid, launch }
      const env = { ...(options.env ?? process.env), [key]: JSON.stringify(child) }
      const args = options.execArgv ?? process.execArgv
      report('launch', { child: launch })
      const execArgv = settings.scenario === 'omit-thread' ? args : ['--import', guard, ...args]
      super(filename, { ...options, env, execArgv })
      const thread = this.threadId
      record(child, process.pid, 'spawn', thread)
      this.once('exit', () => record(child, process.pid, 'close', thread))
    }
  }

  // spawn, fork, execFile and exec converge here after Node normalizes their arguments.
  const spawn = childProcess.ChildProcess.prototype.spawn
  childProcess.ChildProcess.prototype.spawn = function (options) {
    const [argv0, ...args] = options.args
    const { child, argv } = plan(options.file, args, options.shell)
    const pairs = options.envPairs.filter(pair => !pair.startsWith(key + '='))
    pairs.push(key + '=' + JSON.stringify(child))
    this.once('spawn', () => record(child, this.pid, 'spawn'))
    this.once('close', () => record(child, this.pid, 'close'))
    return spawn.call(this, { ...options, args: [argv0, ...argv], envPairs: pairs })
  }

  const spawnSync = childProcess.spawnSync
  childProcess.spawnSync = function (file, args, options) {
    if (!Array.isArray(args)) {
      options = args ?? options
      args = []
    }
    const { child, argv } = plan(file, args, options?.shell)
    const env = { ...(options?.env ?? process.env), [key]: JSON.stringify(child) }
    const result = spawnSync(file, argv, { ...options, env })
    if (result.pid) {
      record(child, result.pid, 'spawn')
      record(child, result.pid, 'close')
    }
    return result
  }

  // execFileSync calls a private spawnSync binding and does not expose the PID.
  childProcess.execFileSync = function (file, args, options) {
    const result = childProcess.spawnSync(file, args, options)
    if (result.error) {
      throw result.error
    }
    if (result.status !== 0) {
      throw Object.assign(new Error('Synchronous fixture process failed'), result)
    }
    return result.stdout
  }
  childProcess.execSync = () => {
    report('uncovered')
    throw new Error('Unmonitored shell launch')
  }
}
