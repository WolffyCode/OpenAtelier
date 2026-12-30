import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import { createChatModel, type ComposerState, type UploadedAttachment } from '../../src/client/model/index.ts'
import { createAttachments } from '../../src/client/model/composer/attachments/index.ts'
import { attachmentStrip, attachmentStyles, savedAttachments, uploadFrom } from '../../src/client/views/composer/attachments/index.ts'
import { styles } from '../../src/client/views/styles.ts'

function uploaded(id: string, fileName: string, mimeType = 'text/plain'): UploadedAttachment {
  return { type: 'uploaded_file', id, fileName, mimeType, size: 1, path: '/example/' + id }
}

async function png() {
  const source = document.createElement('canvas')
  source.width = 300
  source.height = 100
  const context = source.getContext('2d')!
  context.fillStyle = '#ff0000'
  context.fillRect(0, 0, 300, 100)
  const blob = await new Promise<Blob>(resolve => source.toBlob(value => resolve(value!)))
  return new Uint8Array(await blob.arrayBuffer())
}

export function mount(width = 440) {
  const model = createChatModel({ text: '新稿' })
  let state = model.getSnapshot()
  const calls: string[] = []
  const reads: unknown[] = []
  const signals: AbortSignal[] = []
  const wait = Promise.withResolvers<void>()
  const chat = {
    async uploadFile(file: File) {
      calls.push(file.name)
      if (file.name === '报价单' && calls.filter(name => name === file.name).length === 1) {
        throw Object.assign(new Error('上传超时'), { code: 'timeout', requestId: 'slow' })
      }
      if (file.name === '上传中') await wait.promise
      return { requestId: file.name, error: null, file: uploaded(file.name, file.name, file.type) }
    },
    async readImage(ref, signal) {
      reads.push(ref)
      signals.push(signal!)
      if (ref.attachmentId === '没了.png') throw Object.assign(new Error('图片不在了'), { code: 'oa:error.not-found' })
      if (ref.attachmentId === '无权.png') throw new Error('拒绝')
      if (ref.attachmentId === '慢.png') await wait.promise
      const bytes = await png()
      return { bytes, kind: 'image', path: 'example.png', size: bytes.length, modifiedAt: '', mime: 'image/png' }
    },
  } as ChatTabCommands
  function write(change: Partial<ComposerState>) {
    state = { ...state, composer: { ...state.composer, ...change } }
    strip.update(state)
  }
  const files = createAttachments({ read: () => state, write })
  const commands = { ...model.commands, composer: { ...model.commands.composer, ...files } }
  const strip = attachmentStrip({ ...model, commands, getSnapshot: () => state }, chat)
  const host = document.createElement('div')
  host.style.cssText = 'width:' + width + 'px;height:360px'
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = styles + attachmentStyles
  const old = savedAttachments({ text: '旧稿', attachments: [uploaded('a', '旧稿附件'), uploaded('b', '旧稿图片')] })
  shadow.append(style, old, strip.root)
  document.body.append(host)
  strip.update(state)
  return {
    add: (...names: string[]) => files.addFiles(names.map(name => new File(['x'], name,
      { type: name.endsWith('.png') ? 'image/png' : 'text/plain' })), uploadFrom(chat)),
    calls, reads, aborted: () => signals.map(signal => signal.aborted),
    rows: () => state.composer.attachments, release: () => wait.resolve(), dispose: strip.dispose,
  }
}
