import type { AgentAttachment, UploadedImage } from '@openatelier/backend-contract'
import { expect, it, vi } from 'vitest'
import { ConversationRewind, rewindModes } from '../src/client/rewind/rewind.ts'
import { rewindWords } from '../src/client/rewind/locales.ts'

const capabilities = { supportsRewindConversation: true, supportsRewindFiles: true, supportsRewindBoth: true }
const image: UploadedImage = { id: 'a', path: 'a.png', fileName: 'a.png', size: 3, mimeType: 'image/png' }
const file: AgentAttachment = { type: 'uploaded_file', id: 'b', path: 'b.txt', fileName: 'b.txt', size: 2, mimeType: 'text/plain' }
const reference: AgentAttachment = { type: 'text', mimeType: 'text/plain', text: 'src/main.ts' }
const message = { messageId: 'question', text: '  original  ', images: [image], attachments: [file, reference] }
const target = { message, capabilities, activeSegmentStartSeq: 5 }

it('offers exactly the declared modes, including the independent combined capability', () => {
  expect(rewindModes(target)).toEqual(['conversation', 'files', 'both'])
  expect(rewindModes({ message, capabilities: { ...capabilities, supportsRewindBoth: false } })).toEqual(['conversation', 'files'])
  expect(rewindModes({ message, capabilities: { ...capabilities, supportsRewindFiles: false } })).toEqual(['conversation', 'both'])
  expect(rewindModes({ message, capabilities: null })).toEqual([])
})

it('requires a delivered prompt with content in the active provider segment, using the original anchor', () => {
  expect(rewindModes({ ...target, pending: true })).toEqual([])
  expect(rewindModes({ ...target, message: { text: 'hello' } })).toEqual([])
  expect(rewindModes({ ...target, message: { messageId: 'q', text: '  ' } })).toEqual([])
  expect(rewindModes({ ...target, message: { ...message, text: '', attachments: [] } })).toHaveLength(3)
  expect(rewindModes({ ...target, message: { ...message, text: '', images: [] } })).toHaveLength(3)
  expect(rewindModes({ ...target, message: { ...message, timelineCursor: { anchorSeq: 5, seq: 8 } } })).toEqual([])
  expect(rewindModes({ ...target, message: { ...message, timelineCursor: { seq: 4 } } })).toEqual([])
  expect(rewindModes({ ...target, message: { ...message, timelineCursor: { seq: 6 } } })).toHaveLength(3)
})

function setup() {
  const rewind = vi.fn(async () => ({ agentId: 'agent', requestId: 'request', ok: true, error: null }))
  const acquireImage = vi.fn(async (item: UploadedImage) => item.id)
  const draft = { text: '', attachments: [] as string[] }
  const composer = { read: vi.fn(() => draft), restore: vi.fn() }
  const action = new ConversationRewind('agent', { rewind })
  const input = { ...target, acquireImage, composer }
  return { action, input, rewind, acquireImage, draft, composer }
}

it.each(['conversation', 'both'] as const)('acquires images before %s and restores only after success', async (mode) => {
  const { action, input, rewind, acquireImage, composer } = setup()
  const result = await action.run(mode, input)
  expect(rewind).toHaveBeenCalledExactlyOnceWith('agent', 'question', mode)
  expect(acquireImage).toHaveBeenCalledBefore(rewind)
  expect(rewind).toHaveBeenCalledBefore(composer.restore)
  expect(composer.restore).toHaveBeenCalledExactlyOnceWith({ text: message.text, attachments: [
    { kind: 'image', metadata: 'a' }, { kind: 'file', attachment: file }, { kind: 'agent_attachment', attachment: reference },
  ] })
  expect(result).toMatchObject({ kind: 'done', timeline: 'live', restored: true, missing: [] })
})

it('does not read images, touch the draft or request a new timeline for files only', async () => {
  const { action, input, rewind, acquireImage, composer } = setup()
  const result = await action.run('files', input)
  expect(rewind).toHaveBeenCalledExactlyOnceWith('agent', 'question', 'files')
  expect(result).toMatchObject({ kind: 'done', timeline: 'unchanged', restored: false })
  expect(acquireImage).not.toHaveBeenCalled()
  expect(composer.read).not.toHaveBeenCalled()
  expect(composer.restore).not.toHaveBeenCalled()
})

it.each([{ text: 'new', attachments: [] }, { text: ' ', attachments: [] }, { text: '', attachments: ['new.png'] }])(
  'appends after edits made during rewind: %o', async (edit) => {
    const { action, input, draft, composer } = setup()
    const result = action.run('conversation', input)
    Object.assign(draft, edit)
    expect(await result).toMatchObject({ kind: 'done', restored: true })
    expect(composer.restore).toHaveBeenCalledExactlyOnceWith({
      text: edit.text ? `${edit.text}\n\n${message.text}` : message.text,
      attachments: [...edit.attachments, { kind: 'image', metadata: 'a' }, { kind: 'file', attachment: file }, { kind: 'agent_attachment', attachment: reference }],
    })
  },
)

it('reports missing images by name, keeps the others in order', async () => {
  const { action, input, acquireImage, composer } = setup()
  const error = new Error('unavailable')
  acquireImage.mockRejectedValueOnce(error)
  const images = [image, { ...image, id: 'second' }]
  const result = await action.run('both', { ...input, message: { ...message, text: '', images, attachments: [] } })
  expect(result).toMatchObject({ kind: 'done', timeline: 'live', missing: [{ fileName: image.fileName, error }], notice: 'missingImages' })
  expect(composer.restore).toHaveBeenCalledWith({ text: '', attachments: [{ kind: 'image', metadata: 'second' }] })
  expect(rewindWords['zh-CN'].missingImages).toContain('图片')
  expect(rewindWords.en.missingImages).toContain('images')
})

it('rejects an unavailable mode, suppresses a second request and releases the lock after an error', async () => {
  const { action, input, rewind, composer } = setup()
  expect(await action.run('both', { ...input, capabilities: null })).toEqual({ kind: 'unavailable' })
  const error = new Error('provider refused')
  rewind.mockRejectedValueOnce(error)
  const first = action.run('conversation', input)
  expect(await action.run('files', input)).toEqual({ kind: 'pending' })
  await expect(first).rejects.toBe(error)
  expect(composer.restore).not.toHaveBeenCalled()
  expect(rewind).toHaveBeenCalledTimes(1)
  expect(await action.run('files', input)).toMatchObject({ kind: 'done' })
})

it('keeps typed text intact for image-only rewinds and accepts a local image reference', async () => {
  const { action, input, composer, draft } = setup()
  draft.text = 'typing'
  const images = [{ fileName: 'photo.png', handle: 42 }]
  await action.run('both', {
    ...input, message: { messageId: 'q', text: '', images }, acquireImage: async item => item.handle,
  })
  expect(composer.restore).toHaveBeenCalledExactlyOnceWith({ text: 'typing', attachments: [{ kind: 'image', metadata: 42 }] })
})

it('reports an uncertain rewind without retrying or editing the draft', async () => {
  const { action, input, composer, rewind } = setup()
  const error = Object.assign(new Error('lost'), { outcome: 'unknown' })
  rewind.mockRejectedValueOnce(error)
  expect(await action.run('both', input)).toEqual({ kind: 'unknown', notice: 'uncertain', error })
  expect(rewind).toHaveBeenCalledTimes(1)
  expect(composer.restore).not.toHaveBeenCalled()
})
