/** One authenticated JSON line per local CLI connection. No TCP endpoint is opened for commands. */
import { randomBytes } from 'node:crypto'
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { BackendError, remoteError } from '@openatelier/contracts-backend'
import { apiWire, apiIds } from '@openatelier/contracts-plugin'

/** Publish discovery only once the owner is listening. Never remove a replaced discovery file. */
export async function commandSocket(root: string, invoke: (owner: AbortSignal, id: string, input: unknown) => Promise<unknown>) {
  const run = join(root, 'run')
  mkdirSync(run, { recursive: true, mode: 0o700 })
  const stat = lstatSync(run)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077 || realpathSync(run) !== run) {
    throw new BackendError('oa:error.forbidden')
  }
  const directory = mkdtempSync('/tmp/oa-cli-')
  const socket = join(directory, 'backend.sock')
  const token = randomBytes(32).toString('base64url')
  const peers = new Set<Socket>()
  const file = join(run, 'backend.json')
  const temporary = join(run, randomBytes(16).toString('hex'))
  let published: number | undefined
  let closing = false
  async function handle(owner: AbortSignal, text: string) {
    let frame
    try { frame = JSON.parse(text) } catch { throw new BackendError('oa:error.invalid') }
    if (closing || frame?.token !== token) throw new BackendError('oa:error.unauthorized')
    const keys = Object.keys(frame).sort().join(',')
    if (frame.method === apiWire.list && keys === 'method,token') return invoke(owner, apiIds.list, {})
    if (frame.method !== apiWire.invoke || keys !== 'id,input,method,token' || typeof frame.id !== 'string') {
      throw new BackendError('oa:error.invalid')
    }
    return invoke(owner, frame.id, frame.input)
  }
  const server = createServer({ allowHalfOpen: true }, (peer) => {
    if (closing) return peer.destroy()
    peers.add(peer)
    const command = new AbortController()
    peer.once('close', () => {
      command.abort()
      peers.delete(peer)
    })
    peer.on('error', () => peer.destroy())
    peer.setTimeout(15_000, () => peer.destroy())
    peer.setEncoding('utf8')
    let buffer = ''
    let accepted = false
    peer.on('end', () => { if (!accepted) peer.destroy() })
    peer.on('data', (chunk) => {
      if (accepted) return peer.destroy()
      buffer += chunk
      if (Buffer.byteLength(buffer) > 1024 * 1024) return peer.destroy()
      if (!buffer.includes('\n')) return
      accepted = true
      void handle(command.signal, buffer).finally(() => command.abort()).then((value) => {
        peer.end(JSON.stringify({ ok: true, value }) + '\n')
      }, (error) => {
        peer.end(JSON.stringify({ ok: false, error: remoteError(error) }) + '\n')
      })
    })
  })
  async function close() {
    closing = true
    for (const peer of peers) peer.destroy()
    if (server.listening) await new Promise<void>(done => server.close(() => done()))
    if (lstatSync(run, { throwIfNoEntry: false })?.ino === stat.ino) {
      if (published && lstatSync(file, { throwIfNoEntry: false })?.ino === published) unlinkSync(file)
      if (lstatSync(temporary, { throwIfNoEntry: false })) unlinkSync(temporary)
    }
    try { rmdirSync(directory) } catch { /* A changed directory is no longer ours to clean. */ }
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(socket, () => { server.off('error', reject); resolve() })
    })
    chmodSync(socket, 0o600)
    writeFileSync(temporary, JSON.stringify({ socket, token }), { flag: 'wx', mode: 0o600 })
    published = lstatSync(temporary).ino
    renameSync(temporary, file)
    return close
  } catch (error) {
    await close()
    throw error
  }
}
