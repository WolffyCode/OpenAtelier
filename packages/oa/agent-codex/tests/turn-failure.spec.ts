/** What the user is told a failed turn came from, by the words and codes real Codex gave (0.177.4). */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { turnFailureCode } from '../src/turn-failure.ts'

const codeOf = (code: string | undefined, words = '', isOwnAccount = true) => turnFailureCode({ code, words, isOwnAccount })

test('Codex\'s own codes and the status it names tell what a failed turn came from', () => {
  assert.equal(codeOf('responseTooManyFailedAttempts', 'exceeded retry limit, last status: 429 Too Many Requests'), 'rate-limited')
  assert.equal(codeOf('responseTooManyFailedAttempts', 'exceeded retry limit, last status: 503 Service Unavailable'), 'service-error')
  assert.equal(codeOf('internalServerError', 'We’re currently experiencing high demand'), 'service-error')
  assert.equal(codeOf('other', 'stream disconnected before completion: idle timeout waiting for SSE'), 'timeout')
  assert.equal(codeOf('other', 'stream disconnected before completion: error sending request'), 'disconnected')
  assert.equal(codeOf('responseStreamDisconnected'), 'disconnected')
  assert.equal(codeOf('contextWindowExceeded'), 'context-full')
  assert.equal(codeOf('usageLimitExceeded', 'You\'ve hit your usage limit.'), 'usage-limit')
})

test('a request without a key asks for a sign-in, one with a refused key for the key', () => {
  const refused = 'unexpected status 401 Unauthorized: '
  assert.equal(codeOf('httpConnectionFailed', `${refused}Missing bearer or basic authentication in header`), 'login-required')
  assert.equal(codeOf('httpConnectionFailed', `${refused}Missing bearer or basic authentication in header`, false), 'key-refused')
  assert.equal(codeOf('httpConnectionFailed', `${refused}Incorrect API key provided`), 'key-refused')
  assert.deepEqual([codeOf('unauthorized'), codeOf('unauthorized', '', false)], ['login-required', 'key-refused'])
})

test('a command that is gone is told of as such, also one the user named', () => {
  assert.equal(codeOf(undefined, 'Codex binary not found. Install the Codex CLI (https://github.com/openai/codex)'), 'not-installed')
  assert.equal(codeOf(undefined, 'Codex command \'/opt/my codex\' not found'), 'not-installed')
})

test('what Codex does not tell is not guessed at', () => {
  assert.equal(codeOf('httpConnectionFailed', 'unexpected status 404 Not Found'), 'turn-failed')
  assert.equal(codeOf('other', 'something new'), 'turn-failed')
  assert.equal(codeOf(undefined, 'stream disconnected before completion: x'), 'turn-failed')
})
