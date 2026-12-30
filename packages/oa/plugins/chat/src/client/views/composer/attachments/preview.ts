import { remoteError } from '@openatelier/contracts-backend'
import type { ChatTabCommands, ImageReference } from '@openatelier/frontend-plugin-kernel'
import { button, element } from '../../elements.ts'

/** The host verifies ownership. Draw into a bounded canvas without a blob URL or a path from the draft. */
async function draw(chat: ChatTabCommands, ref: ImageReference, signal: AbortSignal, limit: number) {
  const image = await chat.readImage(ref, signal)
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(image.bytes)], { type: image.mime }))
  try {
    signal.throwIfAborted()
    const canvas = element('canvas', '')
    const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法预览图片')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    bitmap.close()
  }
}

const thumbnailSize = 112
const gone = '图片不在了'
const isGone = (error: unknown) => remoteError(error).code === 'oa:error.not-found'
const connectionErrors: (string | undefined)[] = ['oa:error.disconnected', 'oa:error.offline']
export type Reading = 'drawn' | 'gone' | 'disconnected' | 'failed' | 'canceled'

/**
 * Puts a small image that opens a large one in place of what the slot holds. Without the image that stays, with a word if it is gone.
 *
 * @returns Resolves once the slot has what it will show.
 */
export function thumbnail(chat: ChatTabCommands, ref: ImageReference, name: string, slot: HTMLElement, signal: AbortSignal,
  limit = thumbnailSize): Promise<Reading> {
  function preview() {
    const dialog = element('dialog', 'attachment-preview')
    const close = button('关闭预览', '', () => dialog.close(), 'general/close')
    const body = element('div', '', '正在读取图片…')
    dialog.setAttribute('aria-label', name)
    dialog.append(close, body)
    const reader = new AbortController()
    const cancel = () => dialog.close()
    signal.addEventListener('abort', cancel, { once: true })
    dialog.onclose = () => {
      reader.abort()
      signal.removeEventListener('abort', cancel)
      dialog.remove()
    }
    dialog.onkeydown = (event) => { if (event.key === 'Escape') event.stopPropagation() }
    // The slot moves as the text around it is drawn again, and a dialog that moves is no longer above the page.
    const view = slot.getRootNode() as ShadowRoot
    view.append(dialog)
    dialog.showModal()
    void draw(chat, ref, reader.signal, 2048).then((canvas) => {
      if (dialog.open) body.replaceChildren(canvas)
    }, (error: unknown) => { body.textContent = isGone(error) ? gone : '无法预览图片' })
  }
  return draw(chat, ref, signal, limit).then((canvas) => {
    if (signal.aborted) return 'canceled'
    // Read again, it may have the focus, or get it back from the large image.
    const present = slot.querySelector('.attachment-image')
    const open = present ?? button('预览 ' + name, 'attachment-image', preview)
    open.replaceChildren(canvas)
    if (!present) slot.replaceChildren(open)
    return 'drawn'
  }, (error: unknown) => {
    if (signal.aborted) return 'canceled'
    if (isGone(error)) {
      if (!slot.querySelector('.image-gone')) slot.append(element('span', 'image-gone', gone))
      return 'gone'
    }
    return connectionErrors.includes(remoteError(error).code) ? 'disconnected' : 'failed'
  })
}
