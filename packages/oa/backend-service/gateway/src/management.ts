/** Top-level document grants are separate from normal session and deployment credentials. */
import { randomBytes } from 'node:crypto'
import { WebSocket } from 'ws'
import { BackendError, managementWire as wire, publicError, type ManagementFrame } from '@openatelier/contracts-backend'
import type { PluginService } from './plugins.ts'

type Grant = { session: string; expires: number; active: boolean }
type Session = { key: string; expires: number }
const windowMs = 30_000

export function managementAccess() {
  const tickets = new Map<string, Grant>()

  function issue(session: Session, active = false) {
    const now = Date.now()
    for (const [entry, value] of tickets) if (value.expires <= now) tickets.delete(entry)
    if (tickets.size >= 256) throw new BackendError('oa:error.unavailable')
    const ticket = randomBytes(32).toString('base64url')
    const expires = active ? session.expires : Math.min(session.expires, now + windowMs)
    tickets.set(ticket, { session: session.key, expires, active })
    return ticket
  }

  function attach(ws: WebSocket, session: Session, plugins: PluginService) {
    let closed = false
    let resume: string | undefined
    let feed: ReturnType<PluginService['changes']> | undefined
    let lastKey = 0
    let busy = false
    const timer = setTimeout(() => stop(1008), 5000)
    const expiry = setTimeout(() => stop(1008), Math.max(0, session.expires - Date.now()))

    function stop(code = 1000) {
      if (closed) return
      closed = true
      clearTimeout(timer)
      clearTimeout(expiry)
      void feed?.release()
      const next = resume && tickets.get(resume)
      if (resume && next) {
        if (code === 1006 || code === 1001) {
          next.active = false
          next.expires = Math.min(session.expires, Date.now() + windowMs)
        } else tickets.delete(resume)
      }
      if (ws.readyState === WebSocket.OPEN) {
        if (code === 1006) ws.terminate()
        else ws.close(code)
      }
    }

    function send(frame: ManagementFrame) {
      if (closed || ws.readyState !== WebSocket.OPEN) return
      const body = JSON.stringify(frame)
      if (Buffer.byteLength(body) + ws.bufferedAmount > 8 * 1024 * 1024) return stop(1011)
      ws.send(body, (error) => { if (error) stop(1006) })
    }

    function snapshot() {
      try { return plugins.settingsCatalog() } catch { throw new BackendError('oa:error.unavailable') }
    }

    async function follow() {
      try {
        feed = plugins.changes()
        for await (const change of feed) {
          if (closed) return
          const value = snapshot()
          if (value.revision === change.revision) send({ type: wire.change, value })
        }
      } catch { stop(1011) }
    }

    async function handle(text: string) {
      const message = JSON.parse(text)
      const shape = Object.keys(message).sort().join(',')
      if (!resume) {
        if (shape !== 'ticket,type' || message.type !== wire.open || typeof message.ticket !== 'string') return stop(1008)
        const grant = tickets.get(message.ticket)
        if (!grant || grant.session !== session.key || grant.active || grant.expires <= Date.now()) return stop(1008)
        tickets.delete(message.ticket)
        clearTimeout(timer)
        resume = issue(session, true)
        send({ type: wire.ready, resume })
        void follow()
        return
      }

      const { type, key, id, input, revision } = message
      if (!Number.isSafeInteger(key) || key <= lastKey) return stop(1002)
      lastKey = key
      if (type === wire.list && shape === 'key,type') {
        try { send({ type: wire.reply, key, value: snapshot() }) } catch (error) {
          send({ type: wire.reply, key, error: publicError(error) })
        }
        return
      }
      if (type === wire.inspect && shape === 'bundle,key,type') {
        try { send({ type: wire.preview, key, record: plugins.inspect(message.bundle) }) } catch (error) {
          send({ type: wire.reply, key, error: publicError(error) })
        }
        return
      }
      if (type !== wire.apply || shape !== 'id,input,key,revision,type' || typeof id !== 'string' ||
          !Number.isSafeInteger(revision) || revision < 0) return stop(1002)
      if (busy) {
        send({ type: wire.reply, key, error: publicError(new BackendError('oa:error.conflict')) })
        return
      }
      busy = true
      try {
        const value = await plugins.apply(id, input, revision)
        send({ type: wire.reply, key, value })
      } catch (error) {
        send({ type: wire.reply, key, error: publicError(error) })
      } finally { busy = false }
    }

    ws.on('message', (data, binary) => {
      if (closed) return
      if (binary || data.toString().length > 4 * 1024 * 1024 || Date.now() >= session.expires) return stop(1008)
      void handle(data.toString()).catch(() => stop(1002))
    })
    ws.on('error', () => stop(1006))
    ws.once('close', code => stop(code))
    return async () => { stop(); ws.terminate(); await feed?.release() }
  }

  return { issue, attach, clear: () => tickets.clear() }
}
