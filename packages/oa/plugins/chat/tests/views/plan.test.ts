import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentPermissionRequest } from '@openatelier/contracts-backend'
import { planActions, planText } from '../../src/client/views/requests/plan.ts'

const request: AgentPermissionRequest = { id: 'plan', provider: 'claude', name: 'ExitPlanMode', kind: 'plan' }
const implement = { id: 'implement', behavior: 'allow', label: 'Implement', variant: 'primary' } as const
const reject = { id: 'reject', behavior: 'deny', label: 'Reject', variant: 'danger' } as const

test('plan text prefers the native metadata, falling back to input for a blank or missing value', () => {
  const input = { plan: 'original' }
  assert.equal(planText({ ...request, input, metadata: { planText: '  # Checklist' } }), '  # Checklist')
  assert.equal(planText({ ...request, input, metadata: { planText: '  ' } }), 'original')
  assert.equal(planText({ ...request, input }), 'original')
  assert.equal(planText(request), undefined)
})

for (const provider of ['claude', 'codex'] as const) {
  test(provider + ' keeps the native plan action ids and response fields', () => {
    const id = provider === 'claude' ? 'reject' : 'dismiss'
    const actions = planActions({ ...request, provider, actions: [{ ...reject, id }, implement] })
    assert.deepEqual(actions.map(a => a.label), ['拒绝', '按计划做'])
    assert.deepEqual(actions.map(a => a.primary), [false, true])
    assert.deepEqual(actions.map(a => a.response), [
      { behavior: 'deny', selectedActionId: id, message: 'Denied by user' },
      { behavior: 'allow', selectedActionId: 'implement' },
    ])
    assert.equal(actions[1]!.hint, provider === 'claude'
      ? '点了以后，改、删、移动项目里的文件一般不再问你，别的照旧问。' : '点了以后，照你现在选的权限做。')
  })
}

test('a named provider retains the family in the permission request, regardless of the agent label', () => {
  const agent = { provider: 'sample-alpha', pendingPermissions: [{ ...request, actions: [implement] }] }
  const [action] = planActions(agent.pendingPermissions[0]!)
  assert.match(action!.hint!, /改、删、移动/)
})

for (const [name, mode, hint] of [
  ['Bypass', '完全访问', '一般什么都不再问你。'],
  ['Auto mode', '自动模式', '要不要问你，由模型判断。'],
] as const) {
  test('resuming ' + name + ' is a separate outlined choice', () => {
    const resume = { id: 'implement_resume', label: 'Implement with ' + name, behavior: 'allow', variant: 'secondary' } as const
    const actions = planActions({ ...request, actions: [reject, implement, resume] })
    assert.deepEqual(actions.map(a => a.primary), [false, true, false])
    assert.deepEqual(actions[2], { label: '按计划做，用原来的权限', primary: false, mode, hint,
      response: { behavior: 'allow', selectedActionId: 'implement_resume' } })
  })
}

test('without actions the plan supplies exactly the two default responses', () => {
  for (const plan of [request, { ...request, actions: [] }]) {
    const actions = planActions(plan)
    assert.deepEqual(actions.map(a => a.primary), [false, true])
    assert.deepEqual(actions.map(a => a.response), [
      { behavior: 'deny', selectedActionId: 'reject', message: 'Denied by user' },
      { behavior: 'allow', selectedActionId: 'accept' },
    ])
  }
})

test('unknown actions and resume modes keep their names and order, with only one default button', () => {
  const actions = planActions({ ...request, actions: [
    { id: 'modify', label: 'Make changes', behavior: 'allow' }, reject,
    { id: 'implement_resume', label: 'Resume experimental', behavior: 'allow' },
    { id: 'decline', label: 'Decline', behavior: 'deny' },
  ] })
  assert.deepEqual(actions.map(a => a.label), ['Make changes', '拒绝', 'Resume experimental', 'Decline'])
  assert.deepEqual(actions.map(a => a.primary), [true, false, false, false])
  assert.deepEqual(actions.map(a => a.response.selectedActionId), ['modify', 'reject', 'implement_resume', 'decline'])
  assert.ok(actions.every(a => !a.hint))
})

test('an explicit primary takes precedence over earlier actions without a variant', () => {
  const actions = planActions({ ...request, actions: [{ id: 'extra', label: 'Extra', behavior: 'allow' }, implement] })
  assert.deepEqual(actions.map(a => a.primary), [false, true])
})
