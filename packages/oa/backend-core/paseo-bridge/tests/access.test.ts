/** The native permission ID is necessary but does not authorize an arbitrary action. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicError, type AgentPermissionRequest } from '@openatelier/contracts-backend'
import { requestError, simpleCommand } from '../src/access.ts'

test('allows one visible command and rejects other tool or structured decisions', () => {
  const request: AgentPermissionRequest = {
    id: 'pending', provider: 'claude', kind: 'tool', name: 'Bash', input: { command: 'echo fixture' },
  }
  assert.equal(simpleCommand(request), true)
  assert.equal(simpleCommand({ ...request, name: 'CodexBash', provider: 'codex' }), true)
  const unsupported: Partial<AgentPermissionRequest>[] = [
    { name: 'AskUserQuestion' }, { kind: 'question' }, { kind: 'plan' }, { kind: 'mode' },
    { name: 'CodexMcpElicitation', provider: 'codex' }, { provider: 'codex' },
    { input: {} }, { input: { command: '  ' } }, { input: { ...request.input, questions: [] } },
    { input: { ...request.input, dangerouslyDisableSandbox: true } },
    { actions: [{ id: 'persist', label: 'Always allow', behavior: 'allow' }] },
  ]
  for (const fields of unsupported) assert.equal(simpleCommand({ ...request, ...fields }), false)
})

test('native error messages stay local and a lost write receipt cannot claim rejection', () => {
  const timeout = Object.assign(new Error('private-test-data'), { code: 'DAEMON_REQUEST_TIMEOUT' })
  assert.equal(requestError(timeout, true).code, 'oa:error.unconfirmed')
  assert.equal(requestError(timeout, false).code, 'oa:error.timeout')
  assert.deepEqual(publicError(requestError(new Error('private-test-data'), true)), {
    code: 'oa:error.rejected', message: 'Request rejected',
  })
})
