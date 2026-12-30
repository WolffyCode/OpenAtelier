/** Uploads and downloads of one window. Bytes go over HTTP, because the socket carries only JSON. */
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  BackendError, remoteError, transfer, type FileReadResult, type FileUploadInput, type FileUploadResult,
} from '@openatelier/contracts-backend'

/** What the backend core does with the connection of one window. */
export interface Files {
  upload(input: FileUploadInput): Promise<FileUploadResult>
  /** Refuses what this conversation may not read. */
  read(agentId: string, path: string): Promise<FileReadResult>
  /** Finds the path itself and refuses an attachment that this tab does not keep. */
  readDraft(tabId: string, attachmentId: string): Promise<FileReadResult>
}

type Grant = { owner: AbortSignal; expires: number }
const grantMs = 60_000
const grantLimit = 256

/** @returns The whole body, or undefined when it is not as long as announced or the window has gone. */
async function receive(req: IncomingMessage, size: number) {
  // In place, because joining the pieces of a large file at the end would hold up every other window.
  const body = Buffer.allocUnsafe(size)
  let received = 0
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      if (received + chunk.length > size) return
      body.set(chunk, received)
      received += chunk.length
    }
  } catch { return }
  if (received === size) return body
}

export function fileTransfers(files: (owner: AbortSignal) => Files) {
  const grants = new Map<string, Grant>()

  /** One ticket is good for one transfer, and only while the window that asked for it is connected. */
  function grant(owner: AbortSignal) {
    const now = Date.now()
    for (const [ticket, { owner, expires }] of grants) if (owner.aborted || expires <= now) grants.delete(ticket)
    if (grants.size >= grantLimit) throw new BackendError('oa:error.unavailable')
    const ticket = randomBytes(32).toString('base64url')
    grants.set(ticket, { owner, expires: now + grantMs })
    return { ticket }
  }

  function redeem(ticket: unknown) {
    if (typeof ticket !== 'string') return
    const found = grants.get(ticket)
    if (!found || !grants.delete(ticket) || found.owner.aborted || found.expires <= Date.now()) return
    return found.owner
  }

  function fail(res: ServerResponse, status: number, error: unknown) {
    if (res.destroyed) return
    // The rest of a refused body is not read.
    res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' })
    res.end(JSON.stringify(remoteError(error)))
  }

  async function upload(req: IncomingMessage, res: ServerResponse, query: URLSearchParams, owner: AbortSignal) {
    const size = Number(req.headers['content-length'])
    const fileName = query.get('name')
    const mimeType = query.get('type')
    if (!Number.isSafeInteger(size) || size < 0 || !fileName || !mimeType) {
      return fail(res, 400, new BackendError('oa:error.invalid'))
    }
    if (size > transfer.maxBytes) return fail(res, 413, new BackendError('oa:error.overflow', '单个文件不能超过 50 MB'))
    const bytes = await receive(req, size)
    // Nothing of an interrupted upload reaches Paseo.
    if (!bytes || owner.aborted) return
    const result = await files(owner).upload({ fileName, mimeType, bytes })
    if (res.destroyed) return
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
  }

  function request(query: URLSearchParams, { read, readDraft }: Files) {
    const [agentId, path, tabId, attachmentId] = ['agent', 'path', 'tab', 'attachment'].map(name => query.get(name))
    if (agentId && path) return read(agentId, path)
    if (tabId && attachmentId) return readDraft(tabId, attachmentId)
  }

  async function read(res: ServerResponse, query: URLSearchParams, owner: AbortSignal) {
    const found = request(query, files(owner))
    if (!found) return fail(res, 400, new BackendError('oa:error.invalid'))
    const { bytes, ...file } = await found
    if (res.destroyed) return
    res.writeHead(200, {
      // The page makes an image of it. Opened as a document it must not run.
      'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment',
      'Content-Length': bytes.byteLength, [transfer.fileHeader]: encodeURIComponent(JSON.stringify(file)),
    }).end(bytes)
  }

  /** The caller has checked the origin and the login. */
  async function serve(req: IncomingMessage, res: ServerResponse, query: URLSearchParams) {
    const owner = redeem(req.headers[transfer.ticketHeader])
    if (!owner) return fail(res, 403, new BackendError('oa:error.forbidden'))
    const stop = () => { res.destroy() }
    owner.addEventListener('abort', stop, { once: true })
    try {
      if (req.method === 'POST') await upload(req, res, query, owner)
      else await read(res, query, owner)
    } catch (error) {
      fail(res, 502, error)
    } finally {
      owner.removeEventListener('abort', stop)
    }
  }

  return { grant, serve }
}
