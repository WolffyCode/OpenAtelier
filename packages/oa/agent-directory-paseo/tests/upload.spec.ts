import { expect, it, vi } from 'vitest'
import { upload } from '../src/upload.ts'

const pdf = { fileName: '报告.pdf', mimeType: 'application/pdf' }

function fixture() {
  let serial = 0
  return {
    uploadFile: vi.fn(async ({ fileName, mimeType, bytes }: Parameters<Parameters<typeof upload>[0]['uploadFile']>[0]) => {
      const id = 'upload_' + String(++serial)
      return { error: null, file: { type: 'uploaded_file' as const, id, fileName, mimeType, size: bytes.byteLength, path: '/uploads/' + id + '/' + fileName } }
    }),
  }
}

it('keeps the receipts of two files with the same name distinct', async () => {
  const client = fixture()
  const first = await upload(client, { ...pdf, bytes: Uint8Array.of(1) })
  const second = await upload(client, { ...pdf, bytes: Uint8Array.of(2) })
  expect(client.uploadFile.mock.calls.map(([input]) => [...input.bytes])).toEqual([[1], [2]])
  expect(first).toMatchObject({ ...pdf, id: 'upload_1', path: '/uploads/upload_1/报告.pdf' })
  expect(second).toMatchObject({ ...pdf, id: 'upload_2', path: '/uploads/upload_2/报告.pdf' })
})

it('accepts 50 MiB and refuses the next byte before uploading', async () => {
  const client = fixture()
  const limit = 50 * 1024 * 1024
  const bytes = new Uint8Array(limit + 1)
  await expect(upload(client, { ...pdf, bytes: bytes.subarray(0, limit) })).resolves.toMatchObject({ size: limit })
  await expect(upload(client, { ...pdf, bytes })).rejects.toMatchObject({ code: 'invalid' })
  expect(client.uploadFile).toHaveBeenCalledTimes(1)
})

it('reports a failed second upload and refuses missing receipts', async () => {
  const input = { ...pdf, bytes: Uint8Array.of(1) }
  const client = fixture()
  await upload(client, input)
  for (const error of ['disk full', null]) {
    await expect(upload({ uploadFile: async () => ({ file: null, error }) }, input)).rejects.toMatchObject({ code: 'storage' })
  }
})
