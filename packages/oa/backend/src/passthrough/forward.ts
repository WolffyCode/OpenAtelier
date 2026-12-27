/** Carries calls to the paseo service. Every row of the table goes through the two functions here. */
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import {
  type AdaptedCalls, type BackendRow, backendRows, createBackendError, type PluginId, type WatchItem,
} from '@openatelier/backend-contract'
import type { Hooks } from '../hooks/contract.ts'
import type { Kernel } from '../kernel/contract.ts'
import { openOfficial } from './adapters.ts'
import type { Adapters, OfficialSubscription, OpenedWatch } from './contract.ts'
import { hookedCalls, type TellFailed } from './hooked.ts'
import { ItemBuffer } from './item-buffer.ts'

/** The calls of the table. */
export type RowName = keyof typeof backendRows

/** What carrying needs. */
export interface ForwardParts {
  readonly kernel: Pick<Kernel, 'connect'>
  readonly hooks: Hooks
  readonly adapters: Adapters
  /** How many items of one subscription may wait for a slow reader. */
  readonly backlogLimit: number
  readonly tellFailed: TellFailed
}

type AnyCall = (...args: unknown[]) => unknown

/** The table is checked against the client by the compiler, name by name, which a name known only at run time cannot be. */
function methodOf(client: DaemonClient, method: string): AnyCall {
  const call = client[method as keyof DaemonClient] as AnyCall
  return call.bind(client)
}

function adapterOf(adapters: Adapters, name: RowName): AnyCall {
  return adapters[name as keyof AdaptedCalls] as AnyCall
}

/** @returns the error of a subscription that this end gave up; the caller opens it again. */
function lost(message: string): Error {
  return createBackendError({ message, code: 'DAEMON_CONNECTION_LOST' })
}

/**
 * Carries one request.
 * @param parts - what carrying needs.
 * @param name - the call.
 * @param args - its arguments, handed on as they are.
 * @param skippedHooks - plugins to go without.
 * @param signal - gives up waiting for the connection. What was sent is not taken back.
 * @returns what Paseo answers. Rejects with Paseo's own error.
 */
export async function forwardRequest(
  parts: ForwardParts, name: RowName, args: readonly unknown[], skippedHooks: readonly PluginId[], signal: AbortSignal,
): Promise<unknown> {
  const row: BackendRow = backendRows[name]
  const { client } = await parts.kernel.connect(signal)
  if (row.kind === 'adapt') return adapterOf(parts.adapters, name)(client, ...args)
  const isHooked = row.kind === 'pass' && row.hooks !== undefined && !parts.hooks.isEmpty
  if (!isHooked) return methodOf(client, row.method)(...args)
  const changed = await hookedCalls[row.method as keyof typeof hookedCalls](parts.hooks, args, skippedHooks, parts.tellFailed)
  return methodOf(client, row.method)(...changed)
}

/**
 * Carries one subscription.
 * @param parts - what carrying needs.
 * @param name - the call.
 * @param args - its arguments, handed on as they are.
 * @param signal - ends it.
 * @yields the state, again after every reconnection, and each change in between. Rejects once the connection is given up or
 * the reader falls too far behind.
 */
export async function* forwardWatch(
  parts: ForwardParts, name: RowName, args: readonly unknown[], signal: AbortSignal,
): AsyncGenerator<WatchItem<unknown, unknown>, void, undefined> {
  const row: BackendRow = backendRows[name]
  const { client, ended } = await parts.kernel.connect(signal)
  const opened = row.kind === 'adapt'
    ? adapterOf(parts.adapters, name)(client, ...args) as OpenedWatch<unknown, unknown>
    : openOfficial(methodOf(client, row.method)(...args) as OfficialSubscription<unknown>)
  const items = new ItemBuffer<WatchItem<unknown, unknown>>(parts.backlogLimit, () => lost('The reader fell too far behind'))
  const leave = () => { items.finish() }
  const giveUp = () => { items.fail(lost('Connection lost')) }
  signal.addEventListener('abort', leave, { once: true })
  ended.addEventListener('abort', giveUp, { once: true })
  try {
    if (signal.aborted) return
    if (ended.aborted) giveUp()
    opened.subscribe({
      snapshot: (value) => { items.push({ kind: 'snapshot', value }) },
      update: (value) => { items.push({ kind: 'update', value }) },
      error: (error) => { items.fail(error instanceof Error ? error : createBackendError({ message: String(error) })) },
    })
    yield* items.read()
  } finally {
    signal.removeEventListener('abort', leave)
    ended.removeEventListener('abort', giveUp)
    opened.release()
  }
}
