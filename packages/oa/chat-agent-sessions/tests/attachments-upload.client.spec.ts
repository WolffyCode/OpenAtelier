/** Local image handling through the same preparation used by message submission. */
import { expect, it, vi } from 'vitest'
import { checkFileSize, imageType, prepareAttachments } from '../src/client/attachments/upload.ts'
import { submitMessage } from '../src/client/send/submit.ts'

const image = {
  kind: 'image', fileName: 'scan.jpg', mimeType: 'image/jpg',
  readBytes: async () => new Uint8Array([1, 2, 3]),
} as const
const file = { type: 'uploaded_file', fileName: 'scan.jpg', id: 'scan', path: 'scan.jpg', size: 3, mimeType: 'image/jpeg' } as const
const receipt = { requestId: 'upload', file, error: null }
type Upload = Parameters<typeof prepareAttachments>[1]['upload']

it('accepts raster names and types and gives explicit MIME metadata priority', () => {
  for (const extension of ['png', 'jpeg', 'jpg', 'gif', 'webp', 'bmp', 'heic', 'heif', 'avif', 'tiff', 'tif']) {
    expect(imageType('', `img.${extension.toUpperCase()}?v=1#file`)).toMatch(/^image\//u)
  }
  expect(imageType(' Image/JPG; charset=utf-8 ', 'x.png')).toBe('image/jpeg')
  expect(imageType('text/plain', 'x.jpg')).toBeNull()
  expect(imageType('image/svg+xml', 'x.svg')).toBeNull()
})

it('checks raw byte size at 50 MiB before encoding, independent of the provider resize budget', () => {
  const limit = 50 * 1024 * 1024
  expect(() => { checkFileSize('ok.jpg', limit) }).not.toThrow()
  expect(() => { checkFileSize('large.jpg', limit + 1) }).toThrow('large.jpg')
})

it('counts restored images together with local ones and rejects the 101st before uploading', async () => {
  const upload = vi.fn<Upload>()
  const restored = { ...file, role: 'image' } as const
  const hundred = Array.from({ length: 100 }, () => image)
  await expect(prepareAttachments([...hundred, restored], { upload })).rejects.toMatchObject({
    code: 'ATTACHMENT_TOO_MANY_IMAGES',
  })
  expect(upload).not.toHaveBeenCalled()
  upload.mockResolvedValue(receipt)
  const result = await prepareAttachments(hundred, { upload })
  expect(upload).toHaveBeenCalledTimes(100)
  expect(result.attachments).toHaveLength(100)
  expect(result).not.toHaveProperty('images')
})

it('reports the file and original error when the third upload fails and never starts the fourth', async () => {
  const upload = vi.fn<Upload>().mockResolvedValueOnce(receipt).mockResolvedValueOnce(receipt)
    .mockRejectedValueOnce(new Error('connection lost'))
  const items = [image, image, { ...image, fileName: 'third.jpg' }, image]
  await expect(prepareAttachments(items, { upload })).rejects.toThrow('third.jpg: connection lost')
  expect(upload).toHaveBeenCalledTimes(3)
})

it('uploads original bytes and tags only image receipts, retaining previous references', async () => {
  const upload = vi.fn<Upload>().mockResolvedValue(receipt)
  const result = await prepareAttachments([image, { ...image, kind: 'file' }, file], { upload })
  expect(upload).toHaveBeenCalledTimes(2)
  expect(upload).toHaveBeenNthCalledWith(1, { base64: 'AQID', mimeType: 'image/jpeg', fileName: 'scan.jpg' })
  expect(result).toEqual({ attachments: [file, file, { ...file, role: 'image' }] })
})

it.each([
  { ...receipt, file: null },
  { ...receipt, error: 'rejected' },
  { ...receipt, file: { ...file, size: 2 } },
])('rejects an incomplete or inconsistent upload receipt', async (response) => {
  const upload = vi.fn<Upload>().mockResolvedValue(response)
  await expect(prepareAttachments([image], { upload })).rejects.toMatchObject({ fileName: 'scan.jpg' })
})

it('names the unreadable image, sends no partial message and restores all original items', async () => {
  const missing = { ...image, fileName: 'missing.png', readBytes: async () => { throw new Error('unavailable') } }
  const draft = { text: 'compare', attachments: [image, missing] }
  const send = vi.fn()
  const restore = vi.fn()
  const upload = vi.fn<Upload>().mockResolvedValue(receipt)
  const result = await submitMessage({
    agentId: 'chat', chat: { send, switchProvider: vi.fn() },
    composer: { read: () => draft, clear: () => 1, revision: () => 1, restore },
    prepare: items => prepareAttachments(items, { upload }),
    running: false, awaitingPermission: false, preference: 'steer', alternate: false, providerSwitch: null,
  })
  expect(result).toMatchObject({ kind: 'rejected', error: { fileName: 'missing.png', code: 'ATTACHMENT_UNREADABLE' } })
  expect(send).not.toHaveBeenCalled()
  expect(restore).toHaveBeenCalledWith(draft)
})

it('checks the actual bytes again immediately before upload', async () => {
  const upload = vi.fn<Upload>()
  const tooLarge = { ...image, readBytes: async () => new Uint8Array(50 * 1024 * 1024 + 1) }
  await expect(prepareAttachments([tooLarge], { upload })).rejects.toMatchObject({
    code: 'ATTACHMENT_TOO_LARGE', fileName: image.fileName,
  })
  expect(upload).not.toHaveBeenCalled()
})

it('rejects the entire submission for an unsupported image', async () => {
  const unsupported = { ...image, mimeType: 'image/svg+xml', fileName: 'diagram.svg' }
  const draft = { text: 'Explain', attachments: [unsupported] }
  const send = vi.fn()
  const upload = vi.fn<Upload>()
  const restore = vi.fn()
  const result = await submitMessage({
    agentId: 'chat', chat: { send, switchProvider: vi.fn() },
    composer: { read: () => draft, clear: () => 1, revision: () => 1, restore },
    prepare: items => prepareAttachments(items, { upload }),
    running: false, awaitingPermission: false, preference: 'steer', alternate: false, providerSwitch: null,
  })
  expect(result).toMatchObject({ kind: 'rejected', error: { code: 'ATTACHMENT_UNSUPPORTED_IMAGE', fileName: 'diagram.svg' } })
  expect(send).not.toHaveBeenCalled()
  expect(upload).not.toHaveBeenCalled()
  expect(restore).toHaveBeenCalledWith(draft)
})

it('uses a known extension or the binary file default when the browser supplied no type', async () => {
  const upload = vi.fn<Upload>().mockResolvedValue(receipt)
  const item = { ...image, kind: 'file', mimeType: '' } as const
  await prepareAttachments([item, { ...item, fileName: 'data.unknown' }], { upload })
  expect(upload.mock.calls.map(([input]) => input.mimeType)).toEqual(['image/jpeg', 'application/octet-stream'])
})
