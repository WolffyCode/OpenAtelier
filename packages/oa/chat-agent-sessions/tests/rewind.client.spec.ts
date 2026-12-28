import type { AgentAttachment, UploadedImage } from '@openatelier/backend-contract'
import { expect, it, vi } from 'vitest'
import { ConversationRewind, copyPrompt, rewindModes } from '../src/client/rewind/rewind.ts'
import { historyDictionaries } from '../src/client/history/locales.ts'
import { imageNotice, rewindWords } from '../src/client/rewind/locales.ts'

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
  expect(result).toMatchObject({
    kind: 'done', timeline: 'live', restored: true, hasText: true, missing: [], missingCount: 0, notice: { key: 'rewind.done' },
  })
  expect(historyDictionaries.zh['rewind.done']).toBe('已回到那条消息之前，原文在输入框里')
})

it('does not read images, touch the draft or request a new timeline for files only', async () => {
  const { action, input, rewind, acquireImage, composer } = setup()
  const result = await action.run('files', input)
  expect(rewind).toHaveBeenCalledExactlyOnceWith('agent', 'question', 'files')
  expect(result).toMatchObject({
    kind: 'done', timeline: 'unchanged', restored: false, missingCount: 0, notice: { key: 'rewind.filesDone' },
  })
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

it('restores the first and third image in order and counts just the missing middle one without logging its path', async () => {
  const { action, input, acquireImage, composer } = setup()
  const error = Object.assign(new Error('private path'), { code: 'ENOENT' })
  acquireImage.mockResolvedValueOnce('first').mockRejectedValueOnce(error).mockResolvedValueOnce('third')
  const images = [image, { ...image, fileName: 'private/b.png' }, image]
  const result = await action.run('both', { ...input, message: { ...message, images, attachments: [] } })
  expect(result).toMatchObject({
    kind: 'done', hasText: true, missingCount: 1, missing: [{ fileName: 'b.png', code: 'ENOENT' }], notice: { key: 'rewind.doneMissing', count: 1 },
  })
  expect(composer.restore).toHaveBeenCalledWith({ text: message.text, attachments: [
    { kind: 'image', metadata: 'first' }, { kind: 'image', metadata: 'third' },
  ] })
})

it('does not claim to have restored text when the only contents were missing images', async () => {
  const { action, input, acquireImage, composer } = setup()
  acquireImage.mockRejectedValue(new Error('unavailable'))
  const onlyImages = { ...message, text: '', images: [image, image], attachments: [] }
  const result = await action.run('conversation', { ...input, message: onlyImages })
  expect(result).toMatchObject({ restored: false, hasText: false, missingCount: 2, notice: { key: 'rewind.doneNothing', count: 2 } })
  expect(composer.restore).not.toHaveBeenCalled()
  expect(await copyPrompt({ ...input, message })).toMatchObject({
    hasText: true, missingCount: 1, notice: { key: 'rewind.copyMissing', count: 1 },
  })
  expect(composer.restore).toHaveBeenCalledWith(expect.objectContaining({ text: message.text }))
  expect(imageNotice('en', { key: 'rewind.doneMissing', count: 1 })).toContain('1 missing image again')
  expect(imageNotice('en', { key: 'rewind.doneMissing', count: 2 })).toContain('2 missing images again')
  expect(imageNotice('zh', { key: 'rewind.doneNothing', count: 2 })).toEqual('已回到那条消息之前。有 2 张图取不回来，要用就重新贴')
  expect(Object.keys(rewindWords)).toHaveLength(8)
  for (const words of Object.values(rewindWords)) expect(words['rewind.doneMissing']).toContain('{count}')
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

const unconfirmed = 'Paseo could not confirm whether the conversation was rewound. Reload the agent to check, or fork the chat from an earlier message.'

it.each([
  Object.assign(new Error('lost'), { outcome: 'unknown' }),
  Object.assign(new Error('lost'), { code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' }),
  Object.assign(new Error('timed out'), { code: 'DAEMON_REQUEST_TIMEOUT' }),
  new Error(unconfirmed),
])('offers recovery exactly once without repeating an uncertain rewind: %s', async (error) => {
  const { action, input, composer, draft, rewind } = setup()
  rewind.mockRejectedValueOnce(error)
  const result = await action.run('both', input)
  if (result.kind !== 'unknown') throw new Error('Expected recovery')
  const { recovery } = result
  expect(result.closeDialog).toBe(true)
  expect(recovery.view()).toMatchObject({ key: 'rewind.uncertain', text: message.text, actions: ['restore', 'reload'] })
  expect(recovery.keepsDraftOnRejection(new Error(unconfirmed))).toBe(true)
  expect(composer.restore).not.toHaveBeenCalled()
  draft.text = 'new'
  draft.attachments.push('mine')
  recovery.restore()
  recovery.restore()
  expect(composer.restore).toHaveBeenCalledExactlyOnceWith({
    text: `new\n\n${message.text}`, attachments: [
      'mine', { kind: 'image', metadata: 'a' }, { kind: 'file', attachment: file }, { kind: 'agent_attachment', attachment: reference },
    ],
  })
  expect(recovery.view()?.actions).toEqual(['reload'])
  recovery.reloaded('absent')
  expect(recovery.view()).toBeUndefined()
  expect(rewind).toHaveBeenCalledTimes(1)
})

it.each(['present', 'absent'] as const)('keeps the original available until the exact message is checked: %s', async (presence) => {
  const { action, input, rewind, acquireImage, composer } = setup()
  acquireImage.mockRejectedValueOnce(new Error('gone'))
  rewind.mockRejectedValueOnce(new Error(unconfirmed))
  const result = await action.run('conversation', input)
  if (result.kind !== 'unknown') throw new Error('Expected recovery')
  const { recovery } = result
  expect(recovery.messageId).toBe(message.messageId)
  recovery.reloaded('unverified')
  expect(recovery.view()?.actions).toContain('reload')
  recovery.reloaded(presence)
  if (presence === 'absent') {
    expect(recovery.view()).toMatchObject({ key: 'rewind.confirmed', actions: ['close', 'restore'] })
    expect(recovery.restore()).toEqual({ key: 'rewind.copyMissing', count: 1 })
    expect(composer.restore).toHaveBeenCalledOnce()
  } else expect(composer.restore).not.toHaveBeenCalled()
  expect(recovery.view()).toBeUndefined()
})

it('offers only close for an uncertain file-only rewind', async () => {
  const { action, input, rewind, acquireImage, composer } = setup()
  rewind.mockRejectedValueOnce(new Error(unconfirmed))
  const result = await action.run('files', input)
  if (result.kind !== 'unknown') throw new Error('Expected recovery')
  expect(result.recovery.view()).toEqual({ key: 'rewind.filesUncertain', actions: ['close'] })
  result.recovery.restore()
  result.recovery.close()
  expect(result.recovery.view()).toBeUndefined()
  expect(composer.restore).not.toHaveBeenCalled()
  expect(acquireImage).not.toHaveBeenCalled()
})

it('keeps the dialog open if the host was disconnected before rewind could be sent', async () => {
  const { action, input, rewind, composer } = setup()
  const error = Object.assign(new Error('Not connected'), { code: 'DAEMON_CONNECTION_LOST' })
  rewind.mockRejectedValueOnce(error)
  await expect(action.run('conversation', input)).rejects.toMatchObject({ code: error.code, message: error.message })
  expect(composer.restore).not.toHaveBeenCalled()
})

it('reports the exact count when all pictures fail but the original text remains', async () => {
  const { action, input, acquireImage, composer, rewind } = setup()
  acquireImage.mockRejectedValue(new Error('unavailable'))
  const result = await action.run('conversation', { ...input, message: { ...message, images: [image, image], attachments: [] } })
  expect(rewind).toHaveBeenCalledOnce()
  expect(composer.restore).toHaveBeenCalledExactlyOnceWith({ text: message.text, attachments: [] })
  expect(result).toMatchObject({ kind: 'done', hasText: true, missingCount: 2, notice: { key: 'rewind.doneMissing', count: 2 } })
  expect(imageNotice('zh', { key: 'rewind.doneMissing', count: 2 }))
    .toBe('已回到那条消息之前，原文在输入框里。有 2 张图取不回来，要用就重新贴')
})

it('does not claim text was restored just because an attachment or a newer draft survived', async () => {
  const { action, input, acquireImage, composer, draft } = setup()
  draft.text = 'keep'
  acquireImage.mockRejectedValueOnce(new Error('gone'))
  const result = await action.run('conversation', { ...input, message: { ...message, text: '', attachments: [file] } })
  expect(result).toMatchObject({ restored: true, hasText: false, missingCount: 1, notice: { key: 'rewind.doneNothing', count: 1 } })
  expect(composer.restore).toHaveBeenCalledWith({ text: 'keep', attachments: [{ kind: 'file', attachment: file }] })
})

it('logs just the base name and error code on both copy and rewind without logging an error object or a path', async () => {
  const { action, input, acquireImage } = setup()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const error = Object.assign(new Error('read failed under private/path'), { code: 'ENOENT', path: 'private/path/f.png' })
  acquireImage.mockRejectedValue(error)
  try {
    await action.run('conversation', { ...input, message: { ...message, images: [{ ...image, fileName: 'private/path/f.png' }] } })
    await copyPrompt({ ...input, message: { ...message, images: [{ ...image, fileName: 'private\\path\\g.png' }] } })
    expect(warn.mock.calls).toEqual([
      ['rewind image', { fileName: 'f.png', code: 'ENOENT' }],
      ['rewind image', { fileName: 'g.png', code: 'ENOENT' }],
    ])
  } finally {
    warn.mockRestore()
  }
})
