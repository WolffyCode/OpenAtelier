/** Fake control and client with the exact public launch, lock and subscription signatures. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi, type TestContext } from 'vitest'
import type { DaemonInstance } from '@getpaseo/server/daemon-control'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/index.ts'
import type { Connection, Deployment } from '../src/instance.ts'

/** @param context Owns a fresh synthetic desktop installation.
 * @returns Controllable public API doubles and event history.
 */
export function fixture(context: TestContext) {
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
        const listen: string = JSON.parse(readFileSync(configFile, 'utf8')).daemon.listen
        input.onAcquired?.(lock)
        if (state.fail-- > 0) {
          throw new Error('address already in use')
        }
        const ready = { ...lock, listen }
        input.onReady?.(ready)
        state.lock = ready
        return { spawned: !state.existing, instance: ready }
      },
      async stopDaemonInstance(home, options) {
        assert.equal(home, env.PASEO_HOME)
        assert.equal(options?.instance, state.lock)
        assert.equal(options?.force, false)
        assert.equal(options?.keepTerminals, false)
        stops.push(options!.timeoutMs!)
        if (state.release) {
          state.lock = null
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
  return { runtime, config, starts, stops, state, env, listeners, close, tokens, report, unsubscribe, configFile, record, lock }
}
