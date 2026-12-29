import assert from 'node:assert/strict'
import test from 'node:test'
import { canAddAttachment, resolveSubmissionReadiness } from '../../src/client/model/composer/readiness.ts'

const limit = 50 * 1024 * 1024
const file = { type: 'uploaded_file', id: 'f', path: 'uploads/f', fileName: 'f', size: limit, mimeType: 'application/octet-stream' } as const
const draft = { text: ' hello ', attachments: [], isConnected: true, sending: false }
const model = { id: 'one', provider: 'a', label: 'One' }
const first = { providerCount: 1, provider: 'a', model: 'one', availableModels: [model], isModelLoading: false, hasDirectory: true }

test('attachment limit is per file and inclusive, including images and empty files', () => {
  assert.equal(canAddAttachment({ size: 0 }), true)
  assert.equal(canAddAttachment(file), true)
  assert.equal(canAddAttachment({ size: limit + 1 }), false)
  const image = { ...file, role: 'image', size: limit + 1 }
  assert.equal(canAddAttachment(image), false)
  assert.equal([file, file].every(canAddAttachment), true)
  assert.equal([file, image].every(canAddAttachment), false)
})

test('only content, connection, completed uploads and the previous send gate all messages', () => {
  for (const opening of [undefined, first]) {
    const check = (changes: Partial<Parameters<typeof resolveSubmissionReadiness>[0]>) =>
      resolveSubmissionReadiness({ ...draft, ...changes }, opening)
    assert.deepEqual(check({}), { ok: true })
    assert.deepEqual(check({ text: ' \n ', isConnected: false }), { ok: false, reason: 'initialPromptRequired' })
    assert.deepEqual(check({ isConnected: false }), { ok: false, reason: 'hostDisconnected' })
    assert.deepEqual(check({ sending: true }), { ok: false, reason: 'sending' })
    assert.deepEqual(check({ attachments: [{ attachment: file }, { attachment: null }] }), { ok: false, reason: 'attachments' })
    assert.deepEqual(check({ text: '', attachments: [{ attachment: file }] }), { ok: true })
    assert.deepEqual(check({ text: ' ', attachments: [{ attachment: { ...file, role: 'image' } }] }), { ok: true })
  }
})

test('first message reports each missing choice in provider readiness order', () => {
  const check = (changes: Partial<NonNullable<Parameters<typeof resolveSubmissionReadiness>[1]>>) =>
    resolveSubmissionReadiness(draft, { ...first, ...changes })
  assert.deepEqual(check({ providerCount: 0, provider: null }), { ok: false, reason: 'noProviders' })
  assert.deepEqual(check({ provider: null, isModelLoading: true }), { ok: false, reason: 'selectModel' })
  assert.deepEqual(check({ isModelLoading: true, model: '' }), { ok: false, reason: 'modelDefaultsLoading' })
  assert.deepEqual(check({ model: '', hasDirectory: false }), { ok: false, reason: 'noModelAvailable' })
  assert.deepEqual(check({ hasDirectory: false }), { ok: false, reason: 'workspaceDirectoryNotFound' })
  assert.deepEqual(check({ model: null, availableModels: [] }), { ok: true })
  assert.deepEqual(check({ model: null, availableModels: [{ ...model, isSelectable: false }] }), { ok: true })
  assert.deepEqual(check({ provider: 'removed', model: 'unknown' }), { ok: true })
})
