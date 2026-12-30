import { BackendError, remoteError, type RemoteError } from '@openatelier/contracts-backend'
import type { PartHost } from '../../types.ts'
import type { ComposerAttachment, ComposerState, Upload, UploadedAttachment } from '../types.ts'
import { canAddAttachment } from '../readiness.ts'

/** Partition only at submission. Within each group retain selection order, including retried files. */
export function orderAttachments(items: readonly ComposerAttachment[]): UploadedAttachment[] {
  const files: UploadedAttachment[] = []
  const images: UploadedAttachment[] = []
  for (const { attachment } of items) {
    if (!attachment) throw new BackendError('oa:error.conflict', '附件尚未上传成功')
    if (attachment.role === 'image') images.push(attachment)
    else files.push(attachment)
  }
  return [...files, ...images]
}

type Unplaced<Row> = Row extends unknown ? Omit<Row, 'position'> : never
type Local = { inputId: string; file: File; role?: 'file' | 'image'; controller: AbortController }

/** Only pending and failed rows retain a File. Retry always uses the invoking view's live tab command. */
export function createAttachments(host: Pick<PartHost<ComposerState>, 'read' | 'write'>) {
  const local = new Map<string, Local>()
  const items = () => host.read().composer.attachments
  let disposed = false

  const nextPosition = () => Math.max(-1, ...items().map(row => row.position)) + 1

  function uploading(localId: string, file: File) {
    return { localId, fileName: file.name, attachment: null, upload: 'uploading' as const, progress: 0 }
  }

  function replace(next: Unplaced<ComposerAttachment>, entry: Local) {
    const { inputId, detached = [] } = host.read().composer
    if (entry.inputId !== inputId) {
      host.write({ detached: detached.map(row => row.localId === next.localId ? { ...next, position: row.position } : row) })
      return
    }
    const rows = items()
    const index = rows.findIndex(row => row.localId === next.localId)
    if (index < 0) {
      local.delete(next.localId)
      return
    }
    host.write({ attachments: rows.with(index, { ...next, position: rows[index]!.position }) })
  }

  async function start(localId: string, entry: Local, upload: Upload) {
    const { file, controller, role } = entry
    const failed = (error: RemoteError) => replace({ localId, fileName: file.name, upload: 'failed', error, attachment: null }, entry)
    if (controller.signal.aborted) return
    let result: Awaited<ReturnType<Upload>>
    try {
      if (!canAddAttachment(file)) throw new BackendError('oa:error.overflow', '单个文件不能超过 50 MB')
      result = await upload(file, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) failed(remoteError(error))
      return
    }
    if (controller.signal.aborted) return
    if ('failure' in result) return failed(result.failure)
    if (result.error !== null || !result.file) {
      return failed({ name: 'Error', message: result.error ?? '附件上传失败', requestId: result.requestId })
    }
    local.delete(localId)
    const image = role === 'image' || (!role && result.file.mimeType.startsWith('image/'))
    const attachment = image ? { ...result.file, role: 'image' as const } : result.file
    replace({ localId, upload: 'ready', attachment, selectedHere: true }, entry)
  }

  async function addFiles(files: readonly File[], upload: Upload, role?: Local['role']) {
    if (disposed || !files.length) return
    const inputId = host.read().composer.inputId ?? crypto.randomUUID()
    const position = nextPosition()
    const batch = files.map((file) => {
      const localId = crypto.randomUUID()
      const entry = { inputId, file, role, controller: new AbortController() }
      local.set(localId, entry)
      return { localId, entry }
    })
    const added = batch.map(({ localId, entry }, index) => ({ ...uploading(localId, entry.file), position: position + index }))
    host.write({ inputId, attachments: [...items(), ...added] })
    await Promise.all(batch.map(({ localId, entry }) => start(localId, entry, upload)))
  }

  function removeAttachment(localId: string) {
    if (disposed) return
    const rows = items()
    const index = rows.findIndex(row => row.localId === localId)
    const entry = local.get(localId)
    local.delete(localId)
    entry?.controller.abort()
    if (index >= 0) host.write({ attachments: rows.toSpliced(index, 1) })
    else host.write({ detached: host.read().composer.detached?.filter(row => row.localId !== localId) ?? [] })
  }

  function adoptAttachment(localId: string) {
    const { detached = [], inputId = crypto.randomUUID() } = host.read().composer
    const item = detached.find(row => row.localId === localId)
    if (!item || disposed) return
    const entry = local.get(localId)
    if (entry) entry.inputId = inputId
    const attachments = [...items(), { ...item, position: nextPosition() }]
    host.write({ inputId, attachments, detached: detached.filter(row => row !== item) })
  }

  async function retryAttachment(localId: string, upload: Upload) {
    const entry = local.get(localId)
    if (!entry || !items().some(row => row.localId === localId && row.upload === 'failed')) return
    entry.controller = new AbortController()
    replace(uploading(localId, entry.file), entry)
    await start(localId, entry, upload)
  }

  function dispose() {
    disposed = true
    for (const entry of local.values()) entry.controller.abort()
    local.clear()
  }

  return { addFiles, removeAttachment, adoptAttachment, retryAttachment, dispose }
}
