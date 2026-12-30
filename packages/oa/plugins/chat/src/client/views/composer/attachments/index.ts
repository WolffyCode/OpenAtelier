import { remoteError } from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { ChatState, ChatViewModel, ComposerAttachment, MessageContent, Upload } from '../../../model/types.ts'
import { button, element } from '../../elements.ts'
import { icon } from '../../icons.ts'
import { thumbnail } from './preview.ts'

export { attachmentStyles } from './styles.ts'

/** A rejected view callback is a plugin failure at the host boundary. Return the upload failure as data. */
export function uploadFrom(chat: ChatTabCommands): Upload {
  return async (file, signal) => {
    try { return await chat.uploadFile(file, signal) }
    catch (error) { return { failure: remoteError(error) } }
  }
}

function label(name: string) {
  const chip = element('span', 'attachment-label', icon('file-text', 15), element('span', 'attachment-name', name))
  chip.title = name
  return chip
}

export function savedAttachments(message: MessageContent) {
  const root = element('div', 'saved-attachments')
  for (const file of message.attachments) root.append(label(file.fileName))
  root.hidden = !root.childElementCount
  return root
}

export function attachmentStrip(model: ChatViewModel, chat?: ChatTabCommands) {
  const commands = model.commands.composer
  const upload = chat && uploadFrom(chat)
  const list = element('div', 'attachment-list')
  const errors = element('div', 'attachment-errors')
  errors.setAttribute('role', 'status')
  const detached = element('div', 'detached-files')
  detached.setAttribute('role', 'status')
  const root = element('div', 'attachment-strip', detached, list, errors)
  let previousDetached: readonly ComposerAttachment[] | undefined
  let previous: readonly ComposerAttachment[] | undefined
  const rows = new Map<ComposerAttachment, { root: HTMLElement; controller: AbortController }>()

  function create(row: ComposerAttachment) {
    const controller = new AbortController()
    const name = row.upload === 'ready' ? row.attachment.fileName : row.fileName
    const slot = element('div', 'attachment-slot', label(name))
    const item = element('div', 'attachment-item ' + row.upload, slot)
    if (row.upload === 'ready' && row.attachment.role === 'image' && chat) {
      void thumbnail(chat, { attachmentId: row.attachment.id }, name, slot, controller.signal)
    } else if (row.upload === 'uploading') {
      const progress = element('progress', 'attachment-progress')
      progress.setAttribute('aria-label', '正在上传 ' + name)
      item.append(progress)
    } else if (row.upload === 'failed' && upload && commands.retryAttachment) {
      const retry = button('重传', 'attachment-retry', () => {
        void commands.retryAttachment?.(row.localId, upload)
      }, 'rotate-ccw', 14)
      retry.append('重传')
      item.append(retry)
    }
    if (commands.removeAttachment) {
      item.append(button('移除 ' + name, 'attachment-remove', () => commands.removeAttachment?.(row.localId), 'general/close', 14))
    }
    return { root: item, controller }
  }

  function offer(row: ComposerAttachment) {
    const name = row.upload === 'ready' ? row.attachment.fileName : row.fileName
    const add = button('加到这一稿', 'attachment-adopt', () => commands.adoptAttachment?.(row.localId))
    const close = button('忽略 ' + name, 'attachment-remove', () => commands.removeAttachment?.(row.localId), 'general/close', 14)
    const line = element('div', 'detached-file', element('span', '', '原来那稿已经换了，' + name + ' 没带上'), add, close)
    line.dataset.upload = row.upload
    return line
  }

  function update({ composer: { attachments, detached: offered } }: ChatState) {
    root.hidden = !attachments.length && !offered?.length
    if (previousDetached !== offered) {
      previousDetached = offered
      detached.replaceChildren(...(offered ?? []).map(offer))
    }
    if (previous === attachments) return
    previous = attachments
    const current = new Set(attachments)
    for (const [row, item] of rows) {
      if (current.has(row)) continue
      item.controller.abort()
      item.root.remove()
      rows.delete(row)
    }
    errors.replaceChildren()
    attachments.forEach((row, index) => {
      const item = rows.get(row) ?? create(row)
      rows.set(row, item)
      const at = list.children.item(index)
      if (at !== item.root) list.insertBefore(item.root, at)
      if (row.upload === 'failed') {
        errors.append(element('div', '', row.fileName + ' · ' + row.error.message + '，请重传或移除后再发送。'))
      }
    })
  }

  function dispose() {
    for (const item of rows.values()) item.controller.abort()
    rows.clear()
    root.remove()
  }
  return { root, update, dispose }
}
