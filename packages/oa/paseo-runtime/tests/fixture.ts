/** Fake control and client with the exact public launch, lock and subscription signatures. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { chmodSync, existsSync, linkSync, mkdtempSync, realpathSync, renameSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi, type Mock, type TestContext } from 'vitest'
import type { DaemonInstance } from '@getpaseo/server/daemon-control'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import type { Connection, Deployment } from '../src/instance.ts'

interface RuntimeFixture {
  runtime: PaseoRuntime<Connection>
  config: Deployment<Connection>
  starts: Parameters<Deployment<Connection>['control']['startDaemonInstance']>[0][]
  stops: number[]
  state: {
    lock: DaemonInstance | null
    serverId: string
    fail: number
    release: boolean
    connected: Promise<void>
    existing: boolean
    /** Agents in the middle of a turn. */
    working: object[]
    /** When the process with the daemon's PID started, if that can be told. */
    processStartedAt: number | undefined
  }
  env: ReturnType<typeof isolation>['env']
  listeners: Parameters<Connection['subscribeConnectionStatus']>[0][]
  close: Mock<() => Promise<void>>
  /** Sockets the clients were opened on, in order. */
  targets: string[]
  /** Providers the running daemon was told of, by request. */
  told: string[][]
  report: Mock
  stopLater: Mock
  unsubscribe: Mock
  configFile: string
  record: string
  lock: DaemonInstance
  lockFile: string
  socket: string
  /** The daemon's private channel, outside its home. */
  channel: string
  terminal: string
  cleanups: number[]
  leftovers: { socket: boolean; channel: boolean; terminal: boolean; lock: boolean }
  retire: (path: string) => void
}

/** @param path JSON file written by the runtime or the fixture.
 * @returns The parsed document. Callers state the shape they expect.
 */
export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** @param context Owns a fresh synthetic desktop installation.
 * @returns Controllable public API doubles and event history.
 */
export function fixture(context: TestContext): RuntimeFixture {
  const { env, root } = isolation(context)
  const channel = 'alpha'
  const version = '0.22.4'
  const installationId = 'synthetic'
  const configFile = join(env.PASEO_HOME, 'config.json')
  const record = join(env.OA_DATA_ROOT, 'oa', 'contract', 'paseo-instance.json')
  writeFileSync(join(env.OA_DATA_ROOT, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel }), { mode: 0o600 })
  const lock: DaemonInstance = {
    pid: 8765, startedAt: '2026-01-01T00:00:00Z', hostname: 'fixture',
    uid: process.getuid!(), listen: null, serverId: 'fixture',
  }
  const state = {
    lock: null as DaemonInstance | null, serverId: 'fixture',
    fail: 0, release: true, connected: Promise.resolve(), existing: false, working: [],
    processStartedAt: undefined as number | undefined,
  }
  const lockFile = join(env.PASEO_HOME, 'paseo.pid')
  const socket = join(env.PASEO_HOME, 'daemon.sock')
  // The name Paseo gives it: the hash of the home it serves, in a directory every daemon of the user shares.
  // Under /tmp like Paseo's own fallback, since macOS allows a socket path 103 bytes.
  const runtimeDirectory = mkdtempSync(join(realpathSync('/tmp'), 'oa-run-'))
  context.onTestFinished(() => { rmSync(runtimeDirectory, { recursive: true }) })
  const ownerChannel = join(runtimeDirectory, `owner-${createHash('sha256').update(env.PASEO_HOME).digest('hex').slice(0, 16)}.sock`)
  const terminal = join(env.PASEO_HOME, 'terminal-worker', '123.json')
  const cleanups: number[] = []
  const leftovers = { socket: false, channel: false, terminal: false, lock: false }
  let retired = 0
  // A retired file stays beside its place, since the runtime directory may be on another volume than the test root.
  function retire(path: string) {
    if (existsSync(path)) {
      retired++
      renameSync(path, `${path}.retired-${retired}`)
    }
  }
  const targets: string[] = []
  const told: string[][] = []
  /** Closes a listener without unlinking its socket, as after a crash. */
  async function abandonedSocket(path: string) {
    const server = createServer()
    server.listen(path)
    await once(server, 'listening')
    const parked = `${path}.parked`
    renameSync(path, parked)
    await server[Symbol.asyncDispose]()
    renameSync(parked, path)
    chmodSync(path, 0o600)
  }
  const listeners: Parameters<Connection['subscribeConnectionStatus']>[0][] = []
  const starts: Parameters<Deployment<Connection>['control']['startDaemonInstance']>[0][] = []
  const stops: number[] = []
  const report = vi.fn()
  const close = vi.fn(async () => {})
  const unsubscribe = vi.fn()
  const stopLater = vi.fn()
  const config: Deployment<Connection> = {
    providers: { claude: {} }, stopLater,
    root: env.OA_DATA_ROOT, channel, installationId, environment: env, command: process.execPath,
    executable: 'node', server: { version, supervisor: join(root, 'fixture.mjs') },
    processStartedAt: async () => state.processStartedAt,
    report, retries: 1, retryDelayMs: 1, timeoutMs: 5000,
    control: {
      async readDaemonInstance() { return state.lock },
      async startDaemonInstance(input) {
        starts.push(input)
        const { listen } = (readJson(configFile) as { daemon: { listen: string } }).daemon
        input.onAcquired?.(lock)
        if (state.fail-- > 0) {
          throw new Error('address already in use')
        }
        const ready = { ...lock, listen, ownerEndpoint: ownerChannel }
        // Paseo's acquirePidLock removes an empty lock before creating its own.
        if (existsSync(lockFile) && !statSync(lockFile).size) retire(lockFile)
        writeFileSync(lockFile, JSON.stringify(ready), { mode: 0o644, flag: 'wx' })
        if (listen === socket) await abandonedSocket(socket)
        retire(ownerChannel)
        await abandonedSocket(ownerChannel)
        input.onReady?.(ready)
        state.lock = ready
        state.processStartedAt = undefined
        return { spawned: !state.existing, instance: ready }
      },
      async stopDaemonInstance(home, options) {
        assert.equal(home, env.PASEO_HOME)
        assert.equal(options?.force, false)
        assert.equal(options?.keepTerminals, false)
        // Paseo reads the file again, and without one it has no PID to signal.
        if (!existsSync(lockFile)) state.lock = null
        if (!state.lock) {
          assert.equal(options?.instance?.pid, lock.pid)
          assert.equal(options?.instance?.startedAt, lock.startedAt)
          cleanups.push(options.timeoutMs!)
          // Paseo releases only a lock it can read. An empty file names no owner and stays.
          if (!leftovers.lock && existsSync(lockFile) && statSync(lockFile).size) retire(lockFile)
          if (!leftovers.terminal) retire(terminal)
          return { action: 'not_running', pid: null, forced: false, usedLifecycleRpc: false }
        }
        assert.equal(options?.instance, state.lock)
        stops.push(options.timeoutMs!)
        if (state.release) {
          state.lock = null
          retire(lockFile)
          if (!leftovers.socket) retire(socket)
          if (!leftovers.channel) retire(ownerChannel)
          if (!leftovers.terminal) retire(terminal)
        }
        return { action: 'stopped', pid: lock.pid, forced: false, usedLifecycleRpc: true }
      },
    },
    client(target) {
      assert.equal(target, state.lock?.ownerEndpoint)
      return {
        async connect() {
          targets.push(target)
          await state.connected
        },
        close,
        fetchAgents: async () => ({ entries: state.working }),
        // The daemon writes down what it was told, as Paseo does.
        async patchDaemonConfig({ providers = {}, removeProviders = [] }) {
          told.push(Object.keys(providers))
          const config = readJson(configFile) as { agents: { providers: object } }
          const known = config.agents.providers as Record<string, object>
          // It only adds to what it knows of one, and forgets those last, also when it was just told of them.
          for (const [id, settings] of Object.entries(providers)) known[id] = { ...known[id], ...settings }
          for (const id of removeProviders) Reflect.deleteProperty(known, id)
          writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 })
        },
        getLastServerInfoMessage: () => ({ serverId: state.serverId, version }),
        subscribeConnectionStatus(listener) {
          listeners.push(listener)
          return unsubscribe
        },
      }
    },
  }
  const runtime = new PaseoRuntime(config)
  return {
    runtime, config, starts, stops, state, env, listeners, close, targets, told, report, stopLater, unsubscribe, configFile, record, lock,
    lockFile, socket, channel: ownerChannel, terminal, cleanups, leftovers, retire,
  }
}

/** @param from An abandoned socket.
 * @param to Second name for it, as another daemon's socket beside it.
 */
export function copySocket(from: string, to: string): void {
  linkSync(from, to)
}
