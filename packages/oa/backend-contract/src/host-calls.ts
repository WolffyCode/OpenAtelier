/** Turns the interface table into the calls a caller sees. */
import type { CallName, HostBackend, OwnCalls, RequestName, Watch, WatchName } from './calls.ts'
import type { PluginId } from './ids.ts'
import { backendRows } from './rows.ts'
import type { BackendRow } from './table.ts'

/** Whether each call that Paseo has no method for answers with a stream. */
const ownStreams: Readonly<Record<keyof OwnCalls, boolean>> = {
  'kernel.watch': true,
  'kernel.restart': false,
  'chat.resumeCommand': false,
  'windows.watch': true,
}

function isStream(row: BackendRow): boolean {
  return row.kind === 'watch' || (row.kind === 'adapt' && row.isStream === true)
}

const streams: Readonly<Record<string, boolean>> = {
  ...ownStreams,
  ...Object.fromEntries(Object.entries(backendRows).map(([name, row]) => [name, isStream(row)])),
}

/**
 * Tells the calls that answer with a stream.
 * @param name - a call.
 * @returns whether it is one of them.
 */
export function isWatchName(name: CallName): name is WatchName {
  return streams[name] === true
}

/**
 * Tells the names of calls from any other text.
 * @param name - what someone asks for.
 * @returns whether there is such a call.
 */
export function isCallName(name: string): name is CallName {
  return Object.hasOwn(streams, name)
}

/** What carries out the calls of one computer. */
export interface CallCarrier {
  /**
   * @param name - a call that answers once.
   * @param args - its arguments.
   * @param skippedHooks - plugins the caller goes without.
   */
  request(name: RequestName, args: readonly unknown[], skippedHooks: readonly PluginId[]): Promise<unknown>
  /**
   * @param name - a call that answers with a stream.
   * @param args - its arguments.
   */
  open(name: WatchName, args: readonly unknown[]): Watch<unknown, unknown>
}

/**
 * Makes `host.chat.send(...)` and all the others.
 * @param carrier - what carries them out.
 * @param skippedHooks - plugins they go without.
 * @returns the calls of one computer.
 */
export function hostCalls(carrier: CallCarrier, skippedHooks: readonly PluginId[] = []): HostBackend {
  const groups: Record<string, Record<string, unknown>> = {}
  for (const name of Object.keys(streams).filter(isCallName)) {
    const [group = '', call = ''] = name.split('.')
    const calls = groups[group] ??= {}
    calls[call] = isWatchName(name)
      ? (...args: unknown[]) => carrier.open(name, args)
      : (...args: unknown[]) => carrier.request(name, args, skippedHooks)
  }
  const withoutHooks = (plugins: readonly PluginId[]) => hostCalls(carrier, plugins)
  // The table gives the names here and the types in `calls.ts`; TypeScript cannot follow one to the other.
  return { ...groups, withoutHooks } as Partial<HostBackend> as HostBackend
}
