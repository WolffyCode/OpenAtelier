/** Structural doubles at the official client and runtime boundaries. They prove mapping and ordering, not a released daemon. */
import { vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/agent-contracts/public'
import type { Health } from '@openatelier/agent-contracts/host'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { PaseoClient, Snapshot } from '../src/client.ts'
import { UpdateBuffer } from '../src/update-buffer.ts'

type Listener = Parameters<PaseoClient['subscribe']>[0]
type Installation = Awaited<ReturnType<PaseoClient['inspectProviderInstallation']>>['installation']

/** Host every catalog query uses. */
export const hostId = brandString<HostId>('host-1')

/** @param patch Fields that differ from a ready Claude entry.
 * @returns A Claude snapshot entry.
 */
export function claudeSnapshot(patch: Partial<Snapshot> = {}): Snapshot {
  return {
    provider: 'claude', status: 'ready', enabled: true, defaultModeId: 'plan',
    models: [
      { provider: 'claude', id: 'opus', label: 'Opus', isDefault: true },
      { provider: 'claude', id: 'sonnet', label: 'Sonnet', description: 'Fast' },
      { provider: 'claude', id: 'hidden', label: 'Hidden', isSelectable: false },
    ],
    modes: [
      { id: 'plan', label: 'Plan Mode' },
      { id: 'default', label: 'Always Ask', description: 'Ask first' },
    ],
    ...patch,
  }
}

/** A daemon whose answers each test can change, with a record of every call. */
export function fakePaseo() {
  const state = {
    entries: [claudeSnapshot()] as Snapshot[],
    installation: { inspection: { status: 'installed', version: '2.1.326' } } as Installation,
    inspectionError: null as string | null,
    diagnostic: 'Claude Code\n  Binary: claude\n  Auth: {"loggedIn": true, "authMethod": "claude.ai"}',
    acknowledged: true,
    snapshotFailure: undefined as Error | undefined,
  }
  const listeners = new Set<Listener>()
  const released = vi.fn(async () => {})
  const calls = {
    getProvidersSnapshot: vi.fn(async (_options: { cwd?: string }) => {
      if (state.snapshotFailure) throw state.snapshotFailure
      return { entries: state.entries }
    }),
    refreshProvidersSnapshot: vi.fn(async (_options: { cwd?: string; providers: ['claude'] }) => ({ acknowledged: state.acknowledged })),
    inspectProviderInstallation: vi.fn(async () => ({
      provider: 'claude', installation: state.installation, error: state.inspectionError,
    })),
    getProviderDiagnostic: vi.fn(async () => ({ diagnostic: state.diagnostic })),
    observeEvents: vi.fn(() => ({ ready: Promise.resolve(), release: released })),
    subscribe: vi.fn((listener: Listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
  }
  const client: PaseoClient = calls
  /** @param entries Snapshot pushed for a directory. */
  const push = (entries: Snapshot[], cwd?: string) => {
    for (const listener of listeners) {
      listener({ type: 'providers_snapshot_update', payload: { entries, generatedAt: 'now', ...(cwd === undefined ? {} : { cwd }) } })
    }
  }
  return { client, calls, state, push, listeners, released }
}

/** A runtime that hands out leases on demand and records every probe report. */
export function fakeRuntime(client: PaseoClient) {
  const probes: [string, number, 'start' | 'finish'][] = []
  const leases: { lost: AbortController; released: number; generation: number }[] = []
  const health = new UpdateBuffer<Health>()
  const failures: unknown[] = []
  let generation = 0
  const acquire = vi.fn(async (signal: AbortSignal): Promise<Lease<PaseoClient>> => {
    signal.throwIfAborted()
    const failure = failures.shift()
    if (failure) throw failure
    const record = { lost: new AbortController(), released: 0, generation: ++generation }
    leases.push(record)
    return { generation: record.generation, client, lost: record.lost.signal, release: () => { record.released++ } }
  })
  const runtime: Runtime<PaseoClient> = {
    installationId: 'installation-1',
    acquire,
    observe: (signal: AbortSignal) => health.drain(signal),
    recordProbe: (key, leaseGeneration, phase) => { probes.push([key, leaseGeneration, phase]) },
    inspect: vi.fn(), freeze: vi.fn(), thaw: vi.fn(), stop: vi.fn(),
  }
  return { runtime, acquire, probes, leases, health, failures }
}

/** @param iterator Stream under test.
 * @returns The next value, failing the test if the stream ended.
 */
export async function next<T>(iterator: AsyncIterator<T>): Promise<T> {
  const result = await iterator.next()
  if (result.done) throw new Error('stream ended')
  return result.value
}
