import { classify, type OaCommand, type OaCommandRoute } from '@openatelier/backend-contract'
import { randomUUID } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { answer } from './daemon.ts'
import { Channels } from './channel.ts'
import type { OaParts, StartOa } from './contract.ts'
import { cleanLeftovers } from './leftovers.ts'
import { messages } from './locales.ts'
import { readCommand } from './protocol.ts'
import { failure, offlineNote } from './replies.ts'
import { errorCode, listen, removeStaleSocket, type Report } from './sockets.ts'

const readyTimeout = 15_000

async function route(parts: OaParts, channels: Channels, request: OaCommand, signal: AbortSignal, report: Report): Promise<OaCommandRoute> {
  const invocation = classify(request.argv)
  const { kernel } = parts
  const ready = invocation.command === 'restart' ? signal : AbortSignal.any([signal, AbortSignal.timeout(readyTimeout)])
  const cancelled = Promise.withResolvers<never>()
  const cancel = () => { cancelled.reject(ready.reason) }
  ready.addEventListener('abort', cancel, { once: true })
  try {
    ready.throwIfAborted()
    if (invocation.kind === 'backend') {
      return await Promise.race([answer(parts, invocation, ready, report), cancelled.promise])
    }
    if (invocation.kind !== 'forward') return failure(invocation.json, 'OA_UNSUPPORTED', messages.unsupported)
    await Promise.race([kernel.connect(ready), cancelled.promise])
    // connect can return a reconnecting client. Only an online supervisor has an identity to hand out.
    if (kernel.status.state !== 'online') {
      for await (const status of kernel.observe(ready)) {
        if (status.state === 'online' || status.state === 'offline') break
      }
    }
    ready.throwIfAborted()
    const record = kernel.process
    if (kernel.status.state !== 'online' || !record) return failure(invocation.json, 'OA_OFFLINE', offlineNote(kernel.status))
    return { kind: 'forward', home: await channels.offer(record) }
  } catch (error) {
    if (!signal.aborted) report(error)
    if (error instanceof Error && 'code' in error && error.code === 'oa/field-locked') {
      return failure(invocation.json, error.code, error.message)
    }
    if (kernel.status.state === 'offline') return failure(invocation.json, 'OA_OFFLINE', offlineNote(kernel.status))
    if (ready.aborted) return failure(invocation.json, 'OA_TIMEOUT', messages.timeout)
    const [operation, path] = invocation.config?.args ?? []
    if (operation === 'set' && path && /^[\w.-]+$/u.test(path)) {
      return failure(invocation.json, 'OA_CONFIG', messages.field + ' ' + path)
    }
    return failure(invocation.json, 'OA_FAILED', messages.failed)
  } finally {
    ready.removeEventListener('abort', cancel)
  }
}

async function handle(socket: Socket, parts: OaParts, channels: Channels, report: Report) {
  const closed = new AbortController()
  socket.once('close', () => { closed.abort() })
  socket.on('error', (error) => {
    report(error)
    socket.destroy()
  })
  const command = await readCommand(socket)
  if (!command || socket.destroyed) {
    socket.destroy()
    return
  }
  const reply = await route(parts, channels, command, closed.signal, report)
  if (!closed.signal.aborted) socket.end(JSON.stringify(reply) + '\n')
}

function publish(run: string, path: string) {
  const file = join(run, 'backend.json')
  const next = join(run, 'oa-backend-' + String(process.pid) + '-' + randomUUID() + '.tmp')
  const content = JSON.stringify({ socket: path })
  writeFileSync(next, content, { mode: 0o600, flag: 'wx' })
  const stamp = lstatSync(next)
  try {
    renameSync(next, file)
  } catch (error) {
    unlinkSync(next)
    throw error
  }
  return () => {
    const current = lstatSync(file, { throwIfNoEntry: false })
    if (current?.ino === stamp.ino && current.dev === stamp.dev && readFileSync(file, 'utf8') === content) unlinkSync(file)
  }
}

/** @param parts Backend services and the channel's data directory.
 * @param log Records the error code and identifies cleanup warnings separately.
 * @returns Stops accepting requests, releases all channels and removes this listener's publication.
 */
export async function listenOa(parts: OaParts, log: (code: string, cleanup?: true) => void): Promise<() => Promise<void>> {
  const run = join(parts.root, 'run')
  const path = join(run, 'oa.sock')
  mkdirSync(run, { mode: 0o700, recursive: true })
  if (!lstatSync(run).isDirectory()) throw /* plain-error: Refuse a symlink in place of a private directory. */ new Error(messages.listener)
  chmodSync(run, 0o700)
  await removeStaleSocket(path)
  const report: Report = (error) => { log(errorCode(error)) }
  const channels = new Channels(run, parts.kernel, report)
  const clients = new Set<Socket>()
  const tasks = new Set<Promise<void>>()
  const server = createServer((socket) => {
    clients.add(socket)
    socket.once('close', () => { clients.delete(socket) })
    const task = handle(socket, parts, channels, report)
      .catch((error: unknown) => {
        socket.destroy()
        report(error)
      })
      .finally(() => { tasks.delete(task) })
    tasks.add(task)
  })
  let unpublish
  try {
    await listen(server, path, report)
    // Only the process that won the bind can clean up after the previous owner.
    try {
      cleanLeftovers(run)
    } catch (error) {
      log(errorCode(error), true)
    }
    unpublish = publish(run, path)
  } catch (error) {
    if (server.listening) server.close()
    throw error
  }
  return async () => {
    try {
      unpublish()
    } finally {
      const stopped = new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      for (const socket of clients) socket.destroy()
      await Promise.all([stopped, channels.close(), ...tasks])
    }
  }
}

/** @param ctx Owns the listener and all requests in flight.
 * @param parts Backend services. A listener failure leaves other backend functions running.
 */
export const startOa: StartOa = (ctx, parts) => {
  ctx.effect(() => {
    const started = listenOa(parts, (code, cleanup) => {
      ctx.logger.warn(cleanup ? messages.cleanup : messages.transfer, code)
    }).catch((error: unknown) => {
      const known = error instanceof Error && [messages.longPath, messages.inUse].includes(error.message)
      ctx.logger.warn(known ? error.message : messages.listener, errorCode(error))
    })
    return async () => {
      const stop = await started
      if (stop) await stop()
    }
  }, 'oa command listener')
}
