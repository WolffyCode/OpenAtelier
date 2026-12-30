import assert from 'node:assert/strict'
import { test } from 'node:test'
import { draftFields, type FileUploadResult } from '@openatelier/contracts-backend'
import { createChatModel, type ComposerState, type Upload } from '../../src/client/model/index.ts'
import { createAttachments, orderAttachments } from '../../src/client/model/composer/attachments/index.ts'
import { restoreAttachments } from '../../src/client/model/draft.ts'
import { savedDraft } from '../../src/client/plugin/draft.ts'
import { FILE_UPLOAD_MAX_BYTES, resolveSubmissionReadiness } from '../../src/client/model/composer/readiness.ts'

function editor() {
  let state = createChatModel({ text: '原稿' }).getSnapshot()
  const read = () => state
  function write(change: Partial<ComposerState>) {
    state = { ...state, composer: { ...state.composer, ...change } }
  }
  const rows = () => state.composer.attachments
  const ready = () => resolveSubmissionReadiness({ ...state.composer, isConnected: true })
  return { ...createAttachments({ read, write }), read, write, rows, ready }
}

function success(file: File, id = file.name): FileUploadResult {
  return {
    requestId: 'request-' + id, error: null,
    file: { type: 'uploaded_file', id, fileName: file.name, mimeType: file.type, size: file.size, path: '/example/' + id },
  }
}

test('异步完成顺序不改变选择次序，单件失败只重传该件，文件在图片之前', async () => {
  const e = editor()
  const files = [new File(['p'], '同名', { type: 'image/png' }), new File(['a'], '同名'), new File(['b'], '商品清单')]
  const answers = files.map(() => Promise.withResolvers<FileUploadResult>())
  const added = e.addFiles(files, file => answers[files.indexOf(file)]!.promise)
  const ids = e.rows().map(row => row.localId)
  assert.equal(new Set(ids).size, 3)
  assert.equal(e.ready().ok, false)
  assert.throws(() => orderAttachments(e.rows()), { code: 'oa:error.conflict' })
  const good = success(files[2]!, 'third')
  const image = success(files[0]!, 'first')
  answers[2]!.resolve(good)
  answers[1]!.resolve({ file: null, error: 'Upload timed out', requestId: 'second' })
  answers[0]!.resolve(image)
  await added
  assert.deepEqual(e.rows().map(row => row.upload), ['ready', 'failed', 'ready'])
  const failed = e.rows()[1]!
  assert.ok(failed.upload === 'failed')
  assert.equal(failed.error.message, 'Upload timed out')
  assert.equal(failed.error.requestId, 'second')
  assert.equal(e.ready().ok, false)
  assert.deepEqual(savedDraft(e.read()), draftFields({ id: e.read().composer.inputId!, text: '原稿' },
    [{ ...image.file, role: 'image', position: 0 }, { ...good.file, position: 2 }]))
  const next = success(files[1]!, 'second')
  const calls: File[] = []
  const upload: Upload = async (file) => { calls.push(file); return next }
  await Promise.all(ids.map(id => e.retryAttachment(id, upload)).concat(e.retryAttachment(failed.localId, upload)))
  assert.equal(calls.length, 1)
  assert.equal(calls[0], files[1])
  assert.equal(e.ready().ok, true)
  assert.deepEqual(e.rows().map(row => row.localId), ids)
  const ordered = orderAttachments(e.rows())
  assert.equal(ordered[0], next.file)
  assert.equal(ordered[1], good.file)
  assert.deepEqual(ordered[2], { ...image.file, role: 'image' })
  assert.equal(image.file?.role, undefined)
  assert.deepEqual(orderAttachments(restoreAttachments({ attachments: ordered })), ordered)
})

test('只有附件也能发送，明确按文件添加的图片不标为图片，错误保留原字段', async () => {
  const e = editor()
  e.write({ text: '' })
  const file = new File(['sample'], 'a.png', { type: 'image/png' })
  const failure = { name: 'UploadError', message: '断线', code: 'offline', detail: { retry: true } }
  await e.addFiles([file], async () => ({ failure }), 'file')
  const failed = e.rows()[0]!
  assert.ok(failed.upload === 'failed')
  assert.equal(failed.error, failure)
  assert.equal(e.ready().ok, false)
  assert.deepEqual(savedDraft(e.read()), { input: { id: e.read().composer.inputId, text: '' } })
  await e.retryAttachment(failed.localId, async file => success(file))
  assert.deepEqual(orderAttachments(e.rows()), [success(file).file])
  assert.equal(e.ready().ok, true)
  e.removeAttachment(failed.localId)
  assert.equal(e.ready().ok, false)
})

test('移除、重试、编辑和销毁都不会让迟到的上传覆盖新稿', async () => {
  const e = editor()
  const file = new File(['sample'], 'a')
  const wait = Promise.withResolvers<FileUploadResult>()
  let signal: AbortSignal | undefined
  const pending = e.addFiles([file], (_, cancel) => { signal = cancel; return wait.promise })
  const id = e.rows()[0]!.localId
  e.write({ text: '新稿' })
  e.removeAttachment(id)
  assert.ok(signal?.aborted)
  wait.resolve(success(file))
  await pending
  assert.deepEqual(e.rows(), [])
  assert.equal(e.read().composer.text, '新稿')
  await e.addFiles([file], async () => { throw Object.assign(new Error('upload'), { code: 'native' }) })
  const failed = e.rows()[0]!
  assert.ok(failed.upload === 'failed')
  assert.equal(failed.error.code, 'native')
  const late = Promise.withResolvers<FileUploadResult>()
  const retry = e.retryAttachment(failed.localId, (_, cancel) => { signal = cancel; return late.promise })
  const prior = e.read()
  e.dispose()
  assert.ok(signal?.aborted)
  late.reject(new Error('late'))
  await retry
  assert.equal(e.read(), prior)
})

test('单件上限包含 50 MiB，超过时不上传，移除后不影响同批成功项', async () => {
  const e = editor()
  const files = [0, 1].map(extra => Object.defineProperty(new File([], 'edge'), 'size', { value: FILE_UPLOAD_MAX_BYTES + extra }))
  let count = 0
  await e.addFiles(files, async (file) => { count++; return success(file) }, 'image')
  assert.equal(count, 1)
  assert.deepEqual(e.rows().map(row => row.upload), ['ready', 'failed'])
  assert.equal(e.ready().ok, false)
  e.removeAttachment(e.rows()[1]!.localId)
  assert.equal(e.ready().ok, true)
  assert.equal(orderAttachments(e.rows())[0]!.role, 'image')
})
