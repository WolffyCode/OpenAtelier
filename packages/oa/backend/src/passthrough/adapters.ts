/** The calls whose rows say `adapt`, each for the reason its row gives. */
import {
  createBackendError, type MutableDaemonConfigPatch, type SessionOutboundMessage,
} from '@openatelier/backend-contract'
import { maskConfig, removeProvider, saveProvider } from '../providers/index.ts'
import { namedFile } from '../private-files.ts'
import type { Adapters, OfficialSubscription, OpenedWatch } from './contract.ts'

/** Changed by `providers.save` and `providers.remove`, or by the backend alone. */
const lockedFields: readonly string[] = ['providers', 'removeProviders', 'plugins', 'pluginsEnabled', 'listen']

/** @returns the change with the keys hidden that a new configuration brings along. */
function maskedUpdate(message: SessionOutboundMessage): SessionOutboundMessage {
  if (message.type !== 'status' || message.payload.status !== 'daemon_config_changed') return message
  const { payload } = message
  // The payload's type is open; the client has checked it by this status.
  const { config } = payload as typeof payload & { config: Parameters<typeof maskConfig>[0] }
  return { ...message, payload: { ...payload, config: maskConfig(config) } }
}

function refuseLocked(change: MutableDaemonConfigPatch): void {
  const locked = Object.keys(change).filter(field => lockedFields.includes(field))
  if (locked.length === 0) return
  throw createBackendError({ message: `These settings cannot be changed here: ${locked.join(', ')}`, code: 'oa/field-locked' })
}

/**
 * @param isPrivate - whether the file at an absolute path belongs to the paseo service itself, such as the one with its keys.
 * @returns the functions.
 */
export function createAdapters(isPrivate: (path: string) => Promise<boolean>): Adapters {
  return {
    'chat.upload': (client, { fileName, mimeType, base64 }) =>
      client.uploadFile({ fileName, mimeType, bytes: Buffer.from(base64, 'base64') }),
    'queue.watch': (client, agentId) => openQueue(client.agentQueue(agentId)),
    'events.watch': (client, events, options = {}) => {
      const opened = client.observeEvents(events, options)
      return openMasked(opened)
    },
    'providers.save': (client, id, provider) => saveProvider(client, id, provider),
    'providers.remove': (client, id) => removeProvider(client, id),
    'config.get': async client => maskConfig((await client.getDaemonConfig()).config),
    'config.patch': async (client, change) => {
      refuseLocked(change)
      return maskConfig((await client.patchDaemonConfig(change)).config)
    },
    'files.read': async (client, cwd, path) => {
      const file = namedFile(cwd, path)
      if (await isPrivate(file.path)) {
        throw createBackendError({ message: 'This file belongs to the application itself', code: 'oa/file-private' })
      }
      const { bytes, mime, size } = await client.readFile(file.cwd, file.path)
      return { mime, size, base64: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') }
    },
  }
}

type QueueStore = ReturnType<Parameters<Adapters['queue.watch']>[0]['agentQueue']>
type QueueWatch = ReturnType<Adapters['queue.watch']>
type EventsWatch = ReturnType<Adapters['events.watch']>

/** The official queue is an object that changes; each change becomes a copy of the whole queue. */
function openQueue(store: QueueStore): QueueWatch {
  let leave = () => {}
  return {
    subscribe(observer) {
      let isCurrent = false
      const tell = () => {
        const { status, data, error } = store.getSnapshot()
        if (status === 'error') {
          observer.error(error)
          return
        }
        if (status !== 'ready' || data === null) {
          isCurrent = false
          return
        }
        const value = { held: data.meta.held, items: [...data.items] }
        if (isCurrent) observer.update(value)
        else observer.snapshot(value)
        isCurrent = true
      }
      leave = store.subscribe(tell)
      tell()
    },
    release() {
      leave()
    },
  }
}

function openMasked(subscription: OfficialSubscription<{ subscriptionId: string }>): EventsWatch {
  const opened = openOfficial(subscription)
  return {
    subscribe(observer) {
      opened.subscribe({ ...observer, update: (message) => { observer.update(maskedUpdate(message)) } })
    },
    release: () => { opened.release() },
  }
}

/**
 * Follows a subscription of the official client's as it is.
 * @param subscription - what a `watch` row's method gave.
 * @returns it, ready to be read.
 */
export function openOfficial<Snapshot>(subscription: OfficialSubscription<Snapshot>): OpenedWatch<Snapshot, SessionOutboundMessage> {
  return {
    subscribe(observer) {
      subscription.subscribe({
        snapshot: (value) => { observer.snapshot(value) },
        update: (message) => { observer.update(message) },
        error: (error) => { observer.error(error) },
      })
    },
    // The official client reports a release that fails; the subscription is gone here either way.
    release: () => { void subscription.release().catch(() => {}) },
  }
}
