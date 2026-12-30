/** Bytes of the current window travel over HTTP, each with a ticket from its socket. */
import {
  BackendError, restoreError, transfer, type Backend, type FileReadResult, type FileUploadResult, methods,
} from '@openatelier/contracts-backend'

/** For our own page only. It checks beforehand what the user picked and what the conversation refers to. */
export interface Files {
  /** @returns What Paseo's `uploadFile` returned. Its `error` is part of that. */
  upload(file: File, signal?: AbortSignal): Promise<FileUploadResult>
  /**
   * @param agentId - The conversation. Only its folder, uploads and pictures can be read.
   * @param path - Absolute, or relative to that folder.
   * @returns What Paseo's `readFile` returned.
   */
  read(agentId: string, path: string, signal?: AbortSignal): Promise<FileReadResult>
  /**
   * @param tabId - A chat tab whose saved input or unsent messages hold the image.
   * @param attachmentId - The one to read. The backend looks up where it is.
   */
  readDraft(tabId: string, attachmentId: string, signal?: AbortSignal): Promise<FileReadResult>
}

// As in the Paseo App: browsers know no type for most source files, and Paseo refuses a file without one.
const imageTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff',
}

function typeOf({ name, type }: File) {
  if (type) return type
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return imageTypes[extension] ?? 'application/octet-stream'
}

/** @param disconnected - The error for an outcome that nobody can report any more. */
export function openFiles(backend: Pick<Backend, typeof methods.grantFile>, disconnected: () => Error): Files {
  async function request(query: Record<string, string>, init: RequestInit) {
    const { ticket } = await backend[methods.grantFile]()
    init.signal?.throwIfAborted()
    const address = '/oa:wire/' + location.port + transfer.path + '?' + new URLSearchParams(query)
    let response: Response
    let body: ArrayBuffer
    try {
      response = await fetch(address, { ...init, cache: 'no-store', headers: { [transfer.ticketHeader]: ticket } })
      body = await response.arrayBuffer()
    } catch (error) {
      if (init.signal?.aborted) throw error
      throw disconnected()
    }
    if (!response.ok) throw restoreError(JSON.parse(new TextDecoder().decode(body)))
    return { response, body }
  }

  async function download(query: Record<string, string>, signal?: AbortSignal) {
    const { response, body } = await request(query, { signal: signal ?? null })
    const file = JSON.parse(decodeURIComponent(response.headers.get(transfer.fileHeader)!))
    return { ...file, bytes: new Uint8Array(body) }
  }

  return {
    async upload(file, signal) {
      // The backend would refuse it too, but only after the browser has begun to send.
      if (file.size > transfer.maxBytes) throw new BackendError('oa:error.overflow', '单个文件不能超过 50 MB')
      const { body } = await request({ name: file.name, type: typeOf(file) }, { method: 'POST', body: file, signal: signal ?? null })
      return JSON.parse(new TextDecoder().decode(body))
    },
    read: (agentId, path, signal) => download({ agent: agentId, path }, signal),
    readDraft: (tabId, attachmentId, signal) => download({ tab: tabId, attachment: attachmentId }, signal),
  }
}
