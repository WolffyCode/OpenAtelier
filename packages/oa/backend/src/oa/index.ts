import { classify, type OaCommand, type OaCommandRoute } from '@openatelier/backend-contract'
import { randomUUID } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { answer } from './daemon.ts'
import { Channels } from './channel.ts'
import type { OaParts, StartOa } from './contract.ts'
import { messages } from './locales.ts'
import { readCommand } from './protocol.ts'
import { failure, offlineNote } from './replies.ts'
import { listen, removeStaleSocket } from './sockets.ts'

const readyTimeout = 15_000

async function route(parts: OaParts, channels: Channels, request: OaCommand, signal: AbortSignal): Promise<OaCommandRoute> {
  const invocation = classify(request.argv)
  const { kernel } = parts
  const ready = AbortSignal.any([signal, AbortSignal.timeout(readyTimeout)])
  try {
    if (invocation.kind === 'backend') return await answer(parts, invocation, ready)
    if (invocation.kind !== 'forward') return failure(invocation.json, messages.unsupported)
    await kernel.connect(ready)
    // connect can return a reconnecting client. Only an online supervisor has an identity to hand out.
    if (kernel.status.state !== 'online') {
      for await (const status of kernel.observe(ready)) {
        if (status.state === 'online' || status.state === 'offline') break
      }
    }
    ready.throwIfAborted()
    const record = kernel.process
    if (kernel.status.state !== 'online' || !record) return failure(invocation.json, offlineNote(kernel.status))
    return { kind: 'forward', home: await channels.offer(record) }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'oa/field-locked') return failure(invocation.json, error.message)
    if (ready.aborted || kernel.status.state === 'offline') return failure(invocation.json, offlineNote(kernel.status))
    return failure(invocation.json, messages.failed)
  }
}

async function handle(socket: Socket, parts: OaParts, channels: Channels) {
  const closed = new AbortController()
  socket.once('close', () => { closed.abort() })
  socket.on('error', () => { socket.destroy() })
  const command = await readCommand(socket)
  if (!command || socket.destroyed) {
    socket.destroy()
    return
  }
  const reply = await route(parts, channels, command, closed.signal)
  if (!closed.signal.aborted) socket.end(JSON.stringify(reply) + '\n')
}

function publish(run: string, path: string) {
  const file = join(run, 'backend.json')
  const next = join(run, randomUUID())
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
 * @returns Stops accepting requests, releases all channels and removes this listener's publication.
 */
export async function listenOa(parts: OaParts): Promise<() => Promise<void>> {
  const run = join(parts.root, 'run')
  const path = join(run, 'oa.sock')
  mkdirSync(run, { mode: 0o700, recursive: true })
  if (!lstatSync(run).isDirectory()) throw /* plain-error: Refuse a symlink in place of a private directory. */ new Error(messages.listener)
  chmodSync(run, 0o700)
  await removeStaleSocket(path)
  const channels = new Channels(run, parts.kernel)
  const clients = new Set<Socket>()
  const tasks = new Set<Promise<void>>()
  const server = createServer((socket) => {
    clients.add(socket)
    socket.once('close', () => { clients.delete(socket) })
    const task = handle(socket, parts, channels)
      .catch(() => {
        socket.destroy()
        process.emitWarning(messages.transfer)
      })
      .finally(() => { tasks.delete(task) })
    tasks.add(task)
  })
  let unpublish
  try {
    await listen(server, path)
    // Only the process that won the bind can clean up after the previous owner.
    for (const entry of readdirSync(run, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('c-')) rmSync(join(run, entry.name), { recursive: true })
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
    const started = listenOa(parts).catch((error: unknown) => {
      const known = error instanceof Error && [messages.longPath, messages.inUse].includes(error.message)
      process.emitWarning(known ? error.message : messages.listener)
    })
    return async () => {
      const stop = await started
      if (stop) await stop()
    }
  }, 'oa command listener')
}
