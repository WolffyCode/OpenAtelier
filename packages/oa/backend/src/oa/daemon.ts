import type { Invocation, MutableDaemonConfigPatch, OaCommandRoute } from '@openatelier/backend-contract'
import type { Kernel } from '../kernel/contract.ts'
import type { OaParts } from './contract.ts'
import { messages } from './locales.ts'
import type { Report } from './sockets.ts'
import { failure, offlineNote } from './replies.ts'

const probeTimeout = 1500
const local = { starting: 'not_ready', online: 'running', reconnecting: 'running', offline: 'stopped' }

function result(json: boolean, data: Record<string, unknown>): OaCommandRoute {
  const lines = Object.entries(data)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + ': ' + (typeof value === 'string' ? value : JSON.stringify(value)))
  const output = json ? JSON.stringify(data, null, 2) : lines.join('\n')
  return { kind: 'done', stdout: output + '\n', stderr: '', exitCode: 0 }
}

async function status(kernel: Kernel, json: boolean, signal: AbortSignal, report: Report): Promise<OaCommandRoute> {
  const state = kernel.status
  const record = kernel.process
  const data = {
    pid: record?.pid ?? null,
    startedAt: record?.startedAt ?? null,
    serverId: record?.serverId ?? undefined,
    hostname: record?.hostname ?? null,
    localDaemon: local[state.state],
    desktopManaged: record?.desktopManaged === true,
  }
  if (state.state === 'offline') return result(json, { ...data, connectedDaemon: 'not_probed', note: offlineNote(state) })
  if (state.state === 'starting') return result(json, { ...data, connectedDaemon: 'not_probed' })
  if (state.state === 'reconnecting') return result(json, { ...data, connectedDaemon: 'unreachable' })

  const connection = await kernel.connect(signal).catch((error: unknown) => {
    report(error)
    return undefined
  })
  if (!connection) return result(json, { ...data, connectedDaemon: 'unreachable', note: messages.details })
  const { client } = connection
  const observed = await client.getDaemonStatus({ timeout: probeTimeout }).catch((error: unknown) => {
    report(error)
    if (error instanceof Error && 'code' in error && error.code === 'DAEMON_REQUEST_TIMEOUT') return 'timeout' as const
    return 'failed' as const
  })
  const current = kernel.process
  if (!record || record.pid !== current?.pid || record.startedAt !== current.startedAt) {
    return failure(json, 'DAEMON_REPLACED', messages.replaced)
  }
  const connectedDaemon = client.isConnected ? 'reachable' : 'unreachable'
  if (observed === 'failed' || (observed === 'timeout' && !client.isConnected)) return failure(json, 'OA_STATUS', messages.details)
  if (observed === 'timeout') {
    return result(json, { ...data, connectedDaemon, daemonVersion: state.version, note: messages.details })
  }
  return result(json, {
    ...data, daemonVersion: observed.version, workerPid: observed.pid, daemonNode: observed.nodePath,
    providers: observed.providers, terminals: observed.terminalsUnavailable || undefined,
    terminalCleanupUnconfirmed: observed.terminalCleanupUnconfirmed, connectedDaemon,
  })
}

function parseValue(raw: string, literal: boolean): unknown {
  if (literal) return raw
  try {
    return JSON.parse(raw)
  } catch (error) {
    if (error instanceof SyntaxError) return raw
    throw error
  }
}

async function configuration(parts: OaParts, json: boolean, input: NonNullable<Invocation['config']>): Promise<OaCommandRoute> {
  const [operation, path, raw] = input.args
  if (operation !== 'get' && operation !== 'set') return failure(json, 'OA_UNSUPPORTED', messages.unsupported)
  const keys = path?.split('.') ?? []
  if (keys.some(key => !key || ['__proto__', 'prototype', 'constructor'].includes(key))) {
    return failure(json, 'OA_INVALID', messages.invalid)
  }
  if (operation === 'get') {
    if (input.literal || input.args.length > 2) return failure(json, 'OA_INVALID', messages.invalid)
    let value: unknown = await parts.config.get()
    for (const key of keys) {
      if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) {
        value = undefined
        break
      }
      value = Reflect.get(value, key)
    }
    return result(json, { source: 'configured', path: path ?? null, set: value !== undefined, value })
  }
  if (!path || raw === undefined || input.args.length !== 3) return failure(json, 'OA_INVALID', messages.invalid)
  let change: unknown = parseValue(raw, input.literal)
  for (const key of keys.reverse()) change = { [key]: change }
  // The backend's config.patch owns field restrictions and the official client validates the patch.
  await parts.config.patch(change as MutableDaemonConfigPatch)
  return result(json, { path, set: true })
}

/** @param parts Shared kernel and masked configuration operations.
 * @param invocation Parsed locally from the request by the shared classifier.
 * @param signal Deadline and caller disconnection.
 * @param report Records failures without including private data.
 * @returns The backend's answer, never a forwarding address.
 */
export async function answer(parts: OaParts, invocation: Invocation, signal: AbortSignal, report: Report): Promise<OaCommandRoute> {
  const { json, config, command } = invocation
  const { kernel } = parts
  if (config) return configuration(parts, json, config)
  if (command === 'status') return status(kernel, json, signal, report)
  if (command === 'reload') {
    const { client } = await kernel.connect(signal)
    const { appliedPaths, restartRequiredPaths, overrideControlledPaths } = await client.reloadDaemonConfig()
    return result(json, { restartCommand: 'oa daemon restart', appliedPaths, restartRequiredPaths, overrideControlledPaths })
  }
  if (command === 'restart') {
    await kernel.restart()
    return status(kernel, json, signal, report)
  }
  return failure(json, 'OA_UNSUPPORTED', messages.unsupported)
}
