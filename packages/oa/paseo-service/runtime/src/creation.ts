import { randomUUID } from 'node:crypto'
import { createHostTransportFactory, type DaemonTransport } from '@getpaseo/client/node'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import { PaseoRuntimeError } from './api.ts'

type Snapshot = Parameters<NonNullable<Parameters<DaemonClient['createAgent']>[0]['onEvent']>>[0]
type Listener = { snapshot(value: Snapshot | null): void; error(reason: Error): void }

// Paseo generates bare UUIDs for its own requests on this connection.
const request = () => 'oa:creation:' + randomUUID()

/** The SDK exposes creation updates but starts its own observation only when creating. A restored page may only read. */
export function creationChannel(endpoint: string, timeoutMs: number) {
  const open = createHostTransportFactory(endpoint)
  let transport: DaemonTransport
  const transportFactory: typeof open = options => transport = open(options)

  function bind(client: DaemonClient, ended: AbortSignal) {
    return (kind: Snapshot['kind'], idempotencyKey: string) => {
      const requestId = request()
      const released = Promise.withResolvers<void>()
      let listener: Listener | undefined
      let subscriptionId: string | undefined
      let releaseId: string | undefined
      let closing = false
      let revision = -1
      const send = (message: object) => transport.send(JSON.stringify({ type: 'session', message }))
      const timeout = () => new PaseoRuntimeError('oa:runtime.timeout')
      let timer: ReturnType<typeof setTimeout> | undefined
      const off = [
        client.on('creation.subscribe.response', ({ payload }) => {
          if (payload.requestId !== requestId || subscriptionId) return
          clearTimeout(timer)
          subscriptionId = payload.subscriptionId
          if (!subscriptionId) {
            fail(new Error(payload.error || 'Missing creation subscription'))
            return
          }
          if (closing) return cancel()
          if (payload.error !== null) return fail(new Error(payload.error))
          if (payload.snapshot === null) listener?.snapshot(null)
          else publish(payload.snapshot)
        }),
        client.on(kind === 'agent' ? 'agent.create.update' : 'workspace.create.update', ({ payload }) => {
          if (subscriptionId && payload.subscriptionId === subscriptionId && !closing) publish(payload)
        }),
        client.on('rpc_error', ({ payload }) => {
          if (payload.requestId === requestId && !subscriptionId) fail(new Error(payload.error))
          if (payload.requestId === releaseId) {
            released.reject(new Error(payload.error))
            finish()
          }
        }),
        client.on('subscription.release.response', ({ payload }) => {
          if (payload.requestId === releaseId && payload.subscriptionId === subscriptionId) finish()
        }),
      ]
      ended.addEventListener('abort', finish, { once: true })

      function publish(value: Snapshot) {
        if (value.kind !== kind || value.idempotencyKey !== idempotencyKey) return fail(new Error('Wrong creation receipt'))
        if (value.revision <= revision) return
        revision = value.revision
        listener?.snapshot(value)
      }
      function finish() {
        clearTimeout(timer)
        ended.removeEventListener('abort', finish)
        for (const remove of off.splice(0)) remove()
        released.resolve()
      }
      function fail(error: Error) {
        listener?.error(error)
        if (!subscriptionId) finish()
      }
      function cancel() {
        if (!subscriptionId || releaseId) return
        releaseId = request()
        timer = setTimeout(() => {
          released.reject(timeout())
          finish()
        }, timeoutMs)
        void Promise.resolve().then(() => send({
          type: 'subscription.release.request', requestId: releaseId, subscriptionId,
        })).catch((error) => { released.reject(error); finish() })
      }
      return {
        subscribe(observer: Listener) {
          listener = observer
          timer = setTimeout(() => {
            // The reply can still arrive. Keep its listener to release the subscription it names.
            closing = true
            listener?.error(timeout())
            released.resolve()
          }, timeoutMs)
          void Promise.resolve().then(() => send({
            type: 'creation.subscribe.request', kind, idempotencyKey, requestId, subscribe: true,
          })).catch(fail)
          return () => { listener = undefined }
        },
        release() {
          closing = true
          cancel()
          return released.promise
        },
      }
    }
  }
  return { transportFactory, bind }
}
