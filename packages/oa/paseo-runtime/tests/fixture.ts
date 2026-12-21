/** Fake control and client with the exact public launch, lock and subscription signatures. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { existsSync, renameSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi, type Mock, type TestContext } from 'vitest'
import type { DaemonInstance } from '@getpaseo/server/daemon-control'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/index.ts'
import type { Connection, Deployment } from '../src/instance.ts'

interface RuntimeFixture {
  runtime: PaseoRuntime<Connection>
  config: Deployment<Connection>
  starts: Parameters<Deployment<Connection>['control']['startDaemonInstance']>[0][]
  stops: number[]
  state: {
    lock: DaemonInstance | null
    token: string | null
    serverId: string
    fail: number
    release: boolean
    connected: Promise<void>
    existing: boolean
  }
  env: ReturnType<typeof isolation>['env']
  listeners: Parameters<Connection['subscribeConnectionStatus']>[0][]
  close: Mock<() => Promise<void>>
  tokens: string[]
  report: Mock
  unsubscribe: Mock
  configFile: string
  record: string
  lock: DaemonInstance
  lockFile: string
  socket: string
  terminal: string
  cleanups: number[]
  leftovers: { socket: boolean; terminal: boolean; lock: boolean }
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
  const version = '0.21.4'
  const installationId = 'synthetic'
  const configFile = join(env.PASEO_HOME, 'config.json')
  const record = join(env.OA_DATA_ROOT, 'oa', 'contract', 'paseo-instance.json')
  writeFileSync(join(env.OA_DATA_ROOT, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel }), { mode: 0o600 })
  const lock: DaemonInstance = {
    pid: 8765, startedAt: '2026-01-01T00:00:00Z', hostname: 'fixture',
    uid: process.getuid!(), listen: null, serverId: 'fixture',
  }
  const state = {
    lock: null as DaemonInstance | null, token: 'first' as string | null, serverId: 'fixture',
    fail: 0, release: true, connected: Promise.resolve(), existing: false,
  }
  const lockFile = join(env.PASEO_HOME, 'paseo.pid')
  const socket = join(env.PASEO_HOME, 'daemon.sock')
  const terminal = join(env.PASEO_HOME, 'terminal-worker', '123.json')
  const cleanups: number[] = []
  const leftovers = { socket: false, terminal: false, lock: false }
  let retired = 0
  // Retired files stay under the test root until the owning test trashes it.
  function retire(path: string) {
    if (existsSync(path)) {
      retired++
      renameSync(path, join(root, `retired-${retired}`))
    }
  }
  const tokens: string[] = []
  const listeners: Parameters<Connection['subscribeConnectionStatus']>[0][] = []
  const starts: Parameters<Deployment<Connection>['control']['startDaemonInstance']>[0][] = []
  const stops: number[] = []
  const report = vi.fn()
  const close = vi.fn(async () => {})
  const unsubscribe = vi.fn()
  const config: Deployment<Connection> = {
    root: env.OA_DATA_ROOT, channel, installationId, environment: env, command: process.execPath,
    executable: 'node', server: { version, supervisor: join(root, 'fixture.mjs') },
    report, retries: 1, retryDelayMs: 1, timeoutMs: 5000,
    control: {
      async readDaemonInstance() { return state.lock },
      readLocalCredentialForTarget(home, target) {
        assert.equal(home, env.PASEO_HOME)
        assert.equal(target, state.lock?.listen)
        return state.token
      },
      async startDaemonInstance(input) {
        starts.push(input)
        const { listen } = (readJson(configFile) as { daemon: { listen: string } }).daemon
        input.onAcquired?.(lock)
        if (state.fail-- > 0) {
          throw new Error('address already in use')
        }
        const ready = { ...lock, listen }
        // Paseo's acquirePidLock removes an empty lock before creating its own.
        if (existsSync(lockFile) && !statSync(lockFile).size) retire(lockFile)
        writeFileSync(lockFile, JSON.stringify(ready), { mode: 0o644, flag: 'wx' })
        if (listen === socket) {
          // Close the fixture listener without unlinking its socket, as after a crash.
          const server = createServer()
          server.listen(socket)
          await once(server, 'listening')
          const parked = join(root, 'parked')
          renameSync(socket, parked)
          await server[Symbol.asyncDispose]()
          renameSync(parked, socket)
        }
        input.onReady?.(ready)
        state.lock = ready
        return { spawned: !state.existing, instance: ready }
      },
      async stopDaemonInstance(home, options) {
        assert.equal(home, env.PASEO_HOME)
        assert.equal(options?.force, false)
        assert.equal(options?.keepTerminals, false)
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
          if (!leftovers.terminal) retire(terminal)
        }
        return { action: 'stopped', pid: lock.pid, forced: false, usedLifecycleRpc: true }
      },
    },
    client(target, options) {
      assert.equal(target, state.lock?.listen)
      return {
        async connect() {
          tokens.push((await options.localCredential!())!)
          await state.connected
        },
        close,
        getLastServerInfoMessage: () => ({ serverId: state.serverId, version }),
        subscribeConnectionStatus(listener) {
          listeners.push(listener)
          return unsubscribe
        },
      }
    },
  }
  const runtime = new PaseoRuntime(config)
  return { runtime, config, starts, stops, state, env, listeners, close, tokens, report, unsubscribe, configFile, record, lock,
    lockFile, socket, terminal, cleanups, leftovers, retire }
}
