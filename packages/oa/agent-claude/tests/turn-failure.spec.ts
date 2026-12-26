/** What the user is told a failed turn came from, by the words and codes real Claude Code gave (2.1.354). */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { turnFailureCode } from '../src/turn-failure.ts'

const codeOf = (code: string | undefined, words = '', isOwnAccount = true) => turnFailureCode({ code, words, isOwnAccount })

test('Claude Code\'s own codes tell what a failed turn came from, and an unknown one is not guessed at', () => {
  assert.equal(codeOf('rate_limit', 'API Error: Request rejected (429)'), 'rate-limited')
  assert.equal(codeOf('rate_limit', 'You\'ve hit your session limit · resets 3pm'), 'usage-limit')
  assert.equal(codeOf('rate_limit', 'You’ve reached your Fable limit for this week.'), 'usage-limit')
  for (const words of [
    'You\'re out of extra usage · resets 3pm', 'You’re out of usage credits', 'You\'re out of usage credits',
    'Your organization is out of usage credits for Claude Code · ask your admin',
  ]) assert.equal(codeOf('rate_limit', words), 'usage-limit')
  assert.equal(codeOf('rate_limit', 'Rate limit reached'), 'rate-limited')
  assert.equal(codeOf('server_error', 'API Error: 500 Internal server error.'), 'service-error')
  assert.equal(codeOf('server_error', 'Request timed out. If the API is slow to answer'), 'timeout')
  assert.equal(codeOf('server_error', 'API Error: Connection dropped (ECONNRESET).'), 'disconnected')
  assert.equal(codeOf('server_error', 'API Error: Connection to the API was lost (ECONNRESET).'), 'disconnected')
  assert.equal(codeOf('invalid_request', 'Prompt is too long'), 'context-full')
  assert.equal(codeOf('invalid_request', 'API Error: 400 messages: at least one message is required'), 'turn-failed')
  assert.equal(codeOf('model_not_found', 'API Error: Connection dropped'), 'turn-failed')
  assert.equal(codeOf(undefined, 'Request timed out.'), 'turn-failed')
})

test('a refused key asks for a sign-in only on the agent\'s own account', () => {
  const words = 'Not logged in · Please run /login'
  assert.equal(codeOf('authentication_failed', words), 'login-required')
  assert.equal(codeOf('authentication_failed', words, false), 'key-refused')
  assert.equal(codeOf('authentication_failed', 'API Error: 401 Invalid key', false), 'key-refused')
})

test('a command that is gone is told of as such', () => {
  const words = 'Claude binary not found. Install Claude Code (https://github.com/anthropics/claude-code) and ensure it is available in your shell PATH.'
  assert.equal(codeOf(undefined, words), 'not-installed')
})

test('a relay that holds an account back is not said to refuse the key', () => {
  const words = 'API Error: 403 Account temporarily unavailable'
  assert.equal(codeOf('authentication_failed', words, false), 'turn-failed')
  assert.equal(codeOf('authentication_failed', words), 'login-required')
})
