/** Error text must go through the same redaction even as the remaining conversations migrate. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkShownReasons, exposedReasons } from './check-shown-reasons.ts'

test('refuses raw backend messages even with optional access, destructuring or a different caught name', () => {
  for (const source of [
    'return error.message', 'setReason(result.error?.message)', 'return failure.userMessage',
    "show(error['message'])", 'const { userMessage: words } = value', 'const { message } = error',
    'try {} catch (problem) { show(problem.message) }', 'const hint = <p>{error.userMessage}</p>',
  ]) {
    const [problem] = exposedReasons('new.tsx', source, new Set())
    assert.match(problem ?? '', /new\.tsx:1.*shownReason/u, source)
  }
})

test('leaves protocol comparisons, type guards, copy keys, tool messages and the redaction point alone', () => {
  const source = `if (typeof error.message === 'string' && error.message === 'unknown') return shownReason(error)
    if (error.message.includes(unconfirmed)) return false
    return item.message + t('error.messageFirst')`
  assert.deepEqual(exposedReasons('send/submit.ts', source, new Set()), [])
  assert.deepEqual(exposedReasons('errors.ts', 'return error.userMessage ?? error.message', new Set()), [])
})

test('a cutover retires the exact old expression and does not excuse another use in that file', () => {
  const file = 'send/prompts.ts'
  const old = 'this.parts.moves.fail(session, to, result.error.message)'
  assert.deepEqual(exposedReasons(file, old, new Set([1])), [])
  assert.equal(exposedReasons(file, old + '\nshow(error.message)', new Set([1])).length, 1)
  assert.match(exposedReasons(file, old, new Set())[0] ?? '', /刀 1/u)
})

test('the chat client has no other raw error displays', () => { checkShownReasons() })
