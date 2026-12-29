import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveAgentForm, resolveEffectiveSelection } from '../../src/client/model/choices/defaults.ts'
import { canAddAttachment, FILE_UPLOAD_MAX_BYTES, resolveSubmissionReadiness } from '../../src/client/model/composer/readiness.ts'

const file = { type: 'uploaded_file', id: 'f', path: 'uploads/f', fileName: 'f', size: FILE_UPLOAD_MAX_BYTES, mimeType: 'application/octet-stream' } as const
const draft = { text: ' hello ', attachments: [], isConnected: true, sending: false }
const model = { id: 'one', provider: 'a', label: 'One' }
const opening = { providerCount: 1, provider: 'a', effectiveModelId: 'one', availableModels: [model], isModelLoading: false, hasDirectory: true }

test('attachment limit is per file and inclusive, including images and empty files', () => {
  assert.equal(canAddAttachment({ size: 0 }), true)
  assert.equal(canAddAttachment(file), true)
  assert.equal(canAddAttachment({ size: FILE_UPLOAD_MAX_BYTES + 1 }), false)
  const image = { ...file, role: 'image', size: FILE_UPLOAD_MAX_BYTES + 1 }
  assert.equal(canAddAttachment(image), false)
  assert.equal([file, file].every(canAddAttachment), true)
  assert.equal([file, image].every(canAddAttachment), false)
})

test('only content, connection, completed uploads and the previous send gate all messages', () => {
  for (const selection of [undefined, opening]) {
    const check = (changes: Partial<Parameters<typeof resolveSubmissionReadiness>[0]>) =>
      resolveSubmissionReadiness({ ...draft, ...changes }, selection)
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
    resolveSubmissionReadiness(draft, { ...opening, ...changes })
  assert.deepEqual(check({ providerCount: 0, provider: null }), { ok: false, reason: 'noProviders' })
  assert.deepEqual(check({ provider: null, isModelLoading: true }), { ok: false, reason: 'selectModel' })
  assert.deepEqual(check({ isModelLoading: true, effectiveModelId: '' }), { ok: false, reason: 'modelDefaultsLoading' })
  assert.deepEqual(check({ effectiveModelId: '', hasDirectory: false }), { ok: false, reason: 'noModelAvailable' })
  assert.deepEqual(check({ hasDirectory: false }), { ok: false, reason: 'workspaceDirectoryNotFound' })
  assert.deepEqual(check({ effectiveModelId: null, availableModels: [] }), { ok: true })
  assert.deepEqual(check({ effectiveModelId: null, availableModels: [{ ...model, isSelectable: false }] }), { ok: true })
  assert.deepEqual(check({ provider: 'removed', effectiveModelId: 'unknown' }), { ok: true })
})

test('a remembered provider alone can send the first message with its default model and thinking', () => {
  const models = [
    { ...model, id: 'hidden', isDefault: true, isSelectable: false },
    model,
    { ...model, id: 'default-model', isDefault: true, defaultThinkingOptionId: 'high' },
  ]
  const entry = { provider: 'a', status: 'ready', enabled: true, models } as const
  const form = resolveAgentForm({ entries: [entry], preferences: { provider: 'a' } })
  const effective = resolveEffectiveSelection(form, entry)
  assert.equal(form.model, '')
  assert.equal(effective.effectiveModelId, 'default-model')
  assert.equal(effective.effectiveThinkingOptionId, 'high')
  assert.deepEqual(resolveSubmissionReadiness(draft, {
    providerCount: 1, provider: form.provider, effectiveModelId: effective.effectiveModelId,
    availableModels: models, isModelLoading: false, hasDirectory: true,
  }), { ok: true })
})
