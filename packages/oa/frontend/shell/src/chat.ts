import {
  BackendError, draftImage, methods, type Backend, type FileReadResult, type FileUploadResult,
} from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { chatActions, type OpenActions } from './chat-actions.ts'
import { imageInRow, queuedImage } from './chat-images.ts'

export interface ChatServices extends Pick<ChatTabCommands, 'readPreferences' | 'editPreferences'> {
  /** Resolves once every edit made here is stored. */
  save(): Promise<void>
  current(): {
    backend: Backend
    files: {
      upload(file: File, signal?: AbortSignal): Promise<FileUploadResult>
      read(agentId: string, path: string, signal?: AbortSignal): Promise<FileReadResult>
      readDraft(tabId: string, attachmentId: string, signal?: AbortSignal): Promise<FileReadResult>
    }
  }
}
export type Uploaded = Map<string, NonNullable<FileUploadResult['file']>>

function forbidden(): never { throw new BackendError('oa:error.forbidden') }
function fields(value: object, allowed: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) forbidden()
}

/** Capture before the view, and remember File identities rather than paths or names. */
function selections(root: HTMLElement, signal: AbortSignal) {
  const chosen = new WeakSet<File>()
  function accept(files: FileList | null | undefined) {
    for (const file of files ?? []) chosen.add(file)
  }
  const options = { signal, capture: true }
  root.addEventListener('input', (event) => {
    const input = event.composedPath()[0]
    if (event.isTrusted && input instanceof HTMLInputElement && input.type === 'file') accept(input.files)
  }, options)
  root.addEventListener('paste', (event) => { if (event.isTrusted) accept(event.clipboardData?.files) }, options)
  root.addEventListener('drop', (event) => { if (event.isTrusted) accept(event.dataTransfer?.files) }, options)
  return chosen
}

/** What was just picked is still at hand, also before the draft that keeps it is saved. */
async function localImage({ mimeType, size, path }: NonNullable<FileUploadResult['file']>, file: File): Promise<FileReadResult> {
  return { bytes: new Uint8Array(await file.arrayBuffer()), mime: mimeType, size, path,
    modifiedAt: new Date(file.lastModified).toISOString(), kind: 'image' }
}

/** No caller-supplied tab, host or folder. Check the actual live tab again after awaiting a service. */
export function chatCommands(services: ChatServices, current: () => TabRecord | undefined, root: HTMLElement,
  signal: AbortSignal, uploaded: Uploaded, dropped?: WeakSet<File>, open?: OpenActions): ChatTabCommands {
  const selected = selections(root, signal)
  const local = new Map<string, File>()
  signal.addEventListener('abort', () => local.clear(), { once: true })
  const original = current()
  function active() {
    if (signal.aborted) throw new BackendError('oa:error.cancelled')
    const tab = current()
    if (!tab || tab.kind !== 'oa:chat' || tab.id !== original?.id || tab.hostId !== original.hostId) forbidden()
    return tab
  }
  const actions = open && chatActions(active, open)
  const commands: ChatTabCommands = {
    get openUrl() { return actions?.openUrl },
    get openFile() { return actions?.openFile },
    get openAgent() { return actions?.openAgent },
    async suggestDirectories(input) {
      active()
      const options = structuredClone(input)
      fields(options, ['query', 'limit', 'matchMode'])
      const result = await services.current().backend[methods.suggestDirectories]({
        ...options, includeFiles: false, includeDirectories: true,
      })
      active()
      return result
    },
    async uploadFile(file, cancel) {
      active()
      if (!selected.has(file) && !dropped?.has(file)) forbidden()
      const abort = cancel ? AbortSignal.any([signal, cancel]) : signal
      abort.throwIfAborted()
      const result = await services.current().files.upload(file, abort)
      active()
      abort.throwIfAborted()
      if (result.file && !result.error) {
        uploaded.set(result.file.id, structuredClone(result.file))
        if (result.file.mimeType.startsWith('image/')) local.set(result.file.id, file)
      }
      return result
    },
    async readImage(input, cancel) {
      const tab = active()
      const agentId = tab.target?.agentId
      const ref = structuredClone(input)
      fields(ref, ['row', 'src', 'attachmentId'])
      if ('src' in ref ? 'attachmentId' in ref || !ref.row || typeof ref.src !== 'string' || !ref.src
        : typeof ref.attachmentId !== 'string' || !ref.attachmentId) forbidden()
      if (ref.row !== undefined && (typeof ref.row !== 'string' || !ref.row)) forbidden()
      const abort = cancel ? AbortSignal.any([signal, cancel]) : signal
      abort.throwIfAborted()
      const { backend, files } = services.current()

      async function read() {
        if (ref.row !== undefined) {
          if (!agentId) forbidden()
          return files.read(agentId, await imageInRow(backend, agentId, ref), abort)
        }
        const attachmentId = ref.attachmentId ?? forbidden()
        const own = uploaded.get(attachmentId)
        if (own && !own.mimeType.startsWith('image/')) forbidden()
        const file = own && local.get(own.id)
        if (own && file) return localImage(own, file)
        if (draftImage(tab.state, attachmentId)) {
          // The backend looks in the stored draft, which can be behind this page. A failed save is reported where it is made.
          await services.save().catch(() => {})
          abort.throwIfAborted()
          return files.readDraft(tab.id, attachmentId, abort)
        }
        if (!agentId) forbidden()
        return files.read(agentId, own?.path ?? await queuedImage(backend, agentId, attachmentId, abort), abort)
      }
      const image = await read()
      if (active().target?.agentId !== agentId || !image.mime.startsWith('image/')) forbidden()
      abort.throwIfAborted()
      return image
    },
    readPreferences() {
      active()
      const feed = services.readPreferences()
      const stop = () => { void feed.release() }
      signal.addEventListener('abort', stop, { once: true })
      return {
        release() { signal.removeEventListener('abort', stop); return feed.release() },
        async *[Symbol.asyncIterator]() {
          try {
            for await (const value of feed) { active(); yield structuredClone(value) }
          } finally { signal.removeEventListener('abort', stop); await feed.release() }
        },
      }
    },
    async editPreferences(input) {
      active()
      const edit = structuredClone(input)
      if (!edit || typeof edit !== 'object' || (!('directory' in edit) && !('provider' in edit))) forbidden()
      fields(edit, 'directory' in edit ? ['directory'] : ['provider', 'updates'])
      await services.editPreferences(edit)
      active()
    },
  }
  return Object.freeze(commands)
}
