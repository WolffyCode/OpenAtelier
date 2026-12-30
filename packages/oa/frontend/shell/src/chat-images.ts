import { BackendError, methods, type Backend } from '@openatelier/contracts-backend'
import type { ImageReference } from '@openatelier/frontend-plugin-kernel'
import { imageReferences } from '@openatelier/frontend-ui-base'

function denied(): never { throw new BackendError('oa:error.forbidden') }

function imagePath(src: string) {
  let path: string
  try { path = decodeURIComponent(src) } catch { return denied() }
  if (/^file:\/\/\//i.test(path)) path = path.slice(7)
  if (!path || path !== path.trim() || /^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})|[\x00-\x1f]/iu.test(path)) denied()
  return path
}

/** Fetch the projected entry from the server. Neither the plugin's rendered DOM nor its model proves a reference. */
export async function imageInRow(backend: Backend, agentId: string, ref: ImageReference) {
  const { row } = ref
  if (typeof row !== 'string') denied()
  const split = row.lastIndexOf('/')
  const epoch = row.slice(0, split)
  const start = Number(row.slice(split + 1))
  if (split < 1 || !Number.isSafeInteger(start + 1) || start < 1 || String(start) !== row.slice(split + 1)) denied()
  const page = await backend[methods.fetch](agentId, {
    projection: 'projected', direction: 'before', cursor: { epoch, seq: start + 1 }, limit: 1,
  })
  const entry = page.entries[0]
  if (page.agentId !== agentId || page.epoch !== epoch || page.reset || page.staleCursor || page.error ||
      page.entries.length !== 1 || entry?.seqStart !== start ||
      page.retirements?.some(item => item.retireFromSeq <= start && start < item.seq)) denied()
  const { item } = entry
  if (item.type === 'user_message' && ref.attachmentId) {
    return item.images?.find(file => file.id === ref.attachmentId)?.path ?? denied()
  }
  if (item.type !== 'assistant_message' || !ref.src) denied()
  const found = imageReferences(item.text).find(src => src === ref.src)
  return found ? imagePath(found) : denied()
}

export async function queuedImage(backend: Backend, agentId: string, id: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const feed = backend[methods.watchQueue](agentId)
  const release = () => { void feed.release() }
  signal.addEventListener('abort', release, { once: true })
  try {
    for await (const snapshot of feed) {
      if (snapshot.status === 'loading') continue
      if (snapshot.status !== 'ready') denied()
      for (const item of snapshot.data?.items ?? []) {
        for (const file of item.attachments ?? []) {
          if (file.type === 'uploaded_file' && file.id === id && file.role === 'image') return file.path
        }
      }
      break
    }
    return denied()
  } finally {
    signal.removeEventListener('abort', release)
    await feed.release()
  }
}
