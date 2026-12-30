import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attachmentField, draftAttachments, draftFields, draftInput, draftMessages, messageField } from '../src/index.ts'

test('正文和稿号同时生效，迟到的旧附件与待处理消息都不属于当前稿', () => {
  const current = { id: 'b', text: '第二稿' }
  const fields: ReturnType<typeof draftFields> = {
    ...draftFields({ id: 'a', text: '第一稿' }, []),
    ...draftFields(current, [{ id: 'selected' }]),
    [attachmentField('a', 'late')]: { id: 'late' },
    [messageField('held')]: { text: '未送达', attachments: [] },
  }
  assert.deepEqual(draftInput(fields), current)
  assert.deepEqual(draftAttachments(fields), [{ id: 'selected' }])
  assert.deepEqual(draftMessages(fields).map(([id]) => id), ['held'])
  assert.deepEqual(draftAttachments({ [attachmentField('a', 'late')]: { id: 'late' } }), [])
  assert.deepEqual(draftFields(current, []), { input: current })
  assert.deepEqual(draftAttachments({ input: { id: 0, text: '错误' } }), [])
})

test('同稿的两个文件各写各的，移除其中一件不影响另一件，稿号与文件号不能混淆', () => {
  const input = { id: 'same:one', text: '当前' }
  const a = { id: 'file', fileName: '同名' }
  const b = { id: 'second', fileName: '同名' }
  const merged = { ...draftFields(input, [a]), ...draftFields(input, [b]) }
  assert.deepEqual(draftAttachments(merged), [a, b])
  delete merged[attachmentField(input.id, a.id)]
  assert.deepEqual(merged, draftFields(input, [b]))
  merged[attachmentField('same', 'one:file')] = { id: 'one:file' }
  merged[attachmentField(input.id, 'wrong')] = a
  assert.deepEqual(draftAttachments(merged), [b])
})
