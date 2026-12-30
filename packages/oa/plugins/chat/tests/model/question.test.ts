/** Answers are kept per request in the model and leave in the native question format. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest } from '@openatelier/contracts-backend'
import { createChatModel, type PermissionResult } from '../../src/client/model/index.ts'
import { decisionText } from '../../src/client/views/requests/index.ts'
import { agent, disconnected, fixture, flush, id, opened, target } from './fixtures.ts'

const color = { header: '颜色', question: '按钮用什么颜色？', options: [{ label: '蓝色', description: '一样' }, { label: '绿色' }], isOther: true }
const keys = { header: '键盘', question: '哪几个键？', options: [{ label: 'Home' }, { label: 'End' }], multiSelect: true, allowOther: true }
const copy = { header: '文案', question: '写哪句话？', options: [] }

function ask(questions: unknown, extra: object = {}): AgentPermissionRequest {
  return { id: 'ask', kind: 'question', name: 'AskUserQuestion', provider: 'claude', input: { questions, ...extra } }
}

async function asked(request: AgentPermissionRequest, overrides: Parameters<typeof opened>[0] = {}) {
  const chat = await opened(overrides)
  chat.feed.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  const { editQuestion, answerQuestion } = chat.model.commands.requests
  return {
    ...chat, answerQuestion,
    form: () => chat.state().requests.forms.get(request.id)!,
    pick: (index: number) => editQuestion(request.id, { type: 'pick', index }),
    write: (text: string) => editQuestion(request.id, { type: 'write', text }),
    turn: (page: number) => editQuestion(request.id, { type: 'page', page }),
  }
}

test('mixed questions are answered page by page and sent with every original input field', async () => {
  const request = ask([color, keys, copy], { metadata: { source: 'native' } })
  const { pick, write, turn, answerQuestion, decisions, state, form } = await asked(request)
  pick(0)
  turn(1)
  pick(1)
  pick(0)
  write(' Esc ')
  turn(2)
  await answerQuestion('ask')
  assert.deepEqual(decisions, [])
  write('没有找到结果')
  turn(0)
  assert.deepEqual(form().answers.map(answer => answer.text), ['', ' Esc ', '没有找到结果'])
  await answerQuestion('ask')
  const answers = {
    颜色: '蓝色', '按钮用什么颜色？': '蓝色', 键盘: 'End, Home, Esc', '哪几个键？': 'End, Home, Esc',
    文案: '没有找到结果', '写哪句话？': '没有找到结果',
  }
  assert.deepEqual(decisions, [[id, 'ask', { behavior: 'allow', updatedInput: { ...request.input, answers } }]])
  assert.equal(state().requests.forms.size, 0)
})

test('one choice and a written answer replace each other, several choices keep both', async () => {
  const single = await asked(ask([color]))
  single.pick(0)
  single.write('紫色')
  assert.deepEqual(single.form().answers[0], { picked: [], text: '紫色' })
  single.pick(1)
  assert.deepEqual(single.form().answers[0], { picked: [1], text: '' })
  single.pick(1)
  assert.deepEqual(single.form().answers[0], { picked: [], text: '' })
  const several = await asked(ask([keys]))
  several.pick(0)
  several.write('Esc')
  assert.deepEqual(several.form().answers[0], { picked: [0], text: 'Esc' })
})

test('writing needs an explicit option or a question without choices', async () => {
  const { write, form } = await asked(ask([{ ...color, isOther: false }, copy]))
  write('紫色')
  assert.equal(form().answers[0]!.text, '')
  assert.deepEqual(form().questions.map(q => q.writable), [false, true])
})

test('repeated headers keep each answer under its own question', async () => {
  const { write, turn, answerQuestion, decisions } = await asked(ask([copy, { ...copy, question: '第二句？' }]))
  write('甲')
  turn(1)
  write('乙')
  await answerQuestion('ask')
  const response = decisions[0]![2]
  assert.ok(response.behavior === 'allow')
  assert.deepEqual(response.updatedInput!.answers, { 文案: '乙', '写哪句话？': '甲', '第二句？': '乙' })
})

test('an optional question can be sent blank, and stays out of the reply when it offers choices', async () => {
  const { answerQuestion, decisions } = await asked(ask([{ ...color, allowEmpty: true }, { ...copy, allowEmpty: true }]))
  await answerQuestion('ask')
  const response = decisions[0]![2]
  assert.ok(response.behavior === 'allow')
  assert.deepEqual(response.updatedInput!.answers, { 文案: '', '写哪句话？': '' })
})

test('dismissal denies, unless every question is optional text', async () => {
  const plain = await asked(ask([color]))
  plain.pick(0)
  await plain.answerQuestion('ask', true)
  assert.deepEqual(plain.decisions, [[id, 'ask', { behavior: 'deny', message: 'Dismissed by user' }]])
  assert.equal(plain.state().requests.dismissed, true)
  const optional = await asked(ask([{ ...copy, allowEmpty: true }]))
  optional.write('写了一半')
  await optional.answerQuestion('ask', true)
  const response = optional.decisions[0]![2]
  assert.ok(response.behavior === 'allow')
  assert.deepEqual(response.updatedInput!.answers, { 文案: '', '写哪句话？': '' })
})

for (const [name, questions] of [
  ['a missing list', undefined], ['an empty list', []], ['a missing title', [{ question: '?', options: [] }]],
  ['an unnamed choice', [{ ...color, options: [{}] }]], ['a null entry', [null]],
] as const) {
  test('a question with ' + name + ' is read-only even through the model', async () => {
    const { model, answerQuestion, decisions, state } = await asked(ask(questions))
    assert.equal(state().requests.forms.size, 0)
    await answerQuestion('ask')
    assert.deepEqual(decisions, [])
    await answerQuestion('ask', true)
    await model.commands.requests.respond('ask', { behavior: 'allow' })
    await model.commands.requests.respond('ask', { behavior: 'deny' })
    assert.deepEqual(decisions, [])
    assert.deepEqual(state().requests.pending.map(item => item.id), ['ask'])
  })
}

test('answers survive a lost connection and an unanswered submission, and can be submitted again', async () => {
  const lost = Promise.withResolvers<PermissionResult>()
  const received: unknown[] = []
  const f = fixture({
    [methods.get]: async () => ({ agent: { ...agent, pendingPermissions: [ask([color, copy])] }, project: null }),
    [methods.respond]: async (agentId, requestId, resolution) => {
      received.push(resolution)
      if (received.length === 1) return lost.promise
      if (received.length === 2) throw Object.assign(new Error('timeout'), { code: 'DAEMON_REQUEST_TIMEOUT' })
      return { agentId, requestId, resolution }
    },
  })
  const model = createChatModel({ target })
  const link = new AbortController()
  await model.connect(f.api, link.signal)
  const { editQuestion, answerQuestion } = model.commands.requests
  editQuestion('ask', { type: 'pick', index: 0 })
  editQuestion('ask', { type: 'page', page: 1 })
  editQuestion('ask', { type: 'write', text: '没找到' })
  const form = model.getSnapshot().requests.forms.get('ask')
  void answerQuestion('ask')
  editQuestion('ask', { type: 'write', text: '正在交的时候不能改' })
  link.abort(disconnected)
  assert.deepEqual(model.getSnapshot().requests.submitting, {})
  assert.equal(model.getSnapshot().requests.failures.ask?.code, 'oa:error.disconnected')
  await model.connect(f.api)
  assert.equal(model.getSnapshot().requests.forms.get('ask'), form)
  await answerQuestion('ask')
  assert.equal(model.getSnapshot().requests.failures.ask?.code, 'DAEMON_REQUEST_TIMEOUT')
  assert.equal(model.getSnapshot().requests.forms.get('ask'), form)
  await answerQuestion('ask')
  assert.deepEqual(received[2], received[0])
  assert.deepEqual(model.getSnapshot().requests.pending, [])
  await model.dispose()
})

test('several waiting questions keep separate answers, and one answered elsewhere leaves with its answers', async () => {
  const other = { ...ask([copy]), id: 'other' }
  const { feed, model, state, pick } = await asked(ask([color]))
  feed.event({ type: 'permission_requested', provider: 'claude', request: other })
  await flush()
  pick(1)
  model.commands.requests.editQuestion('other', { type: 'write', text: '乙' })
  feed.event({ type: 'permission_resolved', provider: 'claude', requestId: 'ask', resolution: { behavior: 'allow' } })
  await flush()
  assert.deepEqual(state().requests.pending, [other])
  assert.deepEqual([...state().requests.forms.keys()], ['other'])
  assert.equal(state().requests.forms.get('other')!.answers[0]!.text, '乙')
  feed.snapshot({ ...agent, pendingPermissions: [] })
  await flush()
  assert.equal(state().requests.forms.size, 0)
})

test('a later question can be answered first without losing an earlier selection', async () => {
  const other = { ...ask([copy]), id: 'other' }
  const { feed, model, state, pick, answerQuestion, decisions } = await asked(ask([color]))
  feed.event({ type: 'permission_requested', provider: 'claude', request: other })
  await flush()
  pick(0)
  model.commands.requests.editQuestion('other', { type: 'write', text: '乙' })
  await answerQuestion('other')
  await answerQuestion('other', true)
  assert.deepEqual(decisions, [[id, 'other', { behavior: 'allow', updatedInput: {
    ...other.input, answers: { 文案: '乙', '写哪句话？': '乙' },
  } }]])
  assert.deepEqual(state().requests.pending.map(request => request.id), ['ask'])
  assert.deepEqual(state().requests.forms.get('ask')!.answers[0]!.picked, [0])
  await answerQuestion('ask', true)
  assert.deepEqual(decisions[1], [id, 'ask', { behavior: 'deny', message: 'Dismissed by user' }])
})

test('a repeated snapshot keeps the same request, and changed questions start over', async () => {
  const { feed, pick, state, form } = await asked(ask([color]))
  const [request] = state().requests.pending
  pick(0)
  const answered = form()
  feed.snapshot({ ...agent, pendingPermissions: [ask([color])] })
  await flush()
  assert.equal(state().requests.pending[0], request)
  assert.equal(form(), answered)
  feed.snapshot({ ...agent, pendingPermissions: [ask([keys])] })
  await flush()
  assert.deepEqual(form().answers, [{ picked: [], text: '' }])
  assert.equal(form().questions[0]!.header, '键盘')
})

for (const secret of ['p"rivate', 'plain']) {
  test('a secret answer does not outlive its request in a receipt or a failure: ' + secret, async () => {
    let fail = true
    const { write, answerQuestion, state, decisions } = await asked(ask([{ ...copy, isSecret: true }]), {
      [methods.respond]: async (agentId, requestId, resolution) => {
        if (fail) throw Object.assign(new Error('refused ' + JSON.stringify(resolution)), { code: 'REFUSED', request: resolution })
        return { agentId, requestId, resolution }
      },
    })
    write(secret)
    await answerQuestion('ask')
    const failure = state().requests.failures.ask!
    assert.equal(failure.code, 'REFUSED')
    assert.match(failure.message, /^refused .*••••/)
    const inner = JSON.stringify(secret).slice(1, -1)
    assert.ok(!JSON.stringify(failure).includes(secret) && !failure.message.includes(inner))
    fail = false
    await answerQuestion('ask')
    assert.deepEqual(decisions, [])
    assert.deepEqual(state().requests.result, { agentId: id, requestId: 'ask', resolution: { behavior: 'allow' } })
    assert.ok(!JSON.stringify(state()).includes(inner))
  })
}

for (const [mine, theirs, outcome] of [
  ['dismiss', { behavior: 'allow', updatedInput: { answers: { 文案: '甲' } } }, '已回答'],
  ['submit', { behavior: 'deny', message: 'Dismissed by user' }, '没有回答'],
  ['submit', { behavior: 'allow', updatedInput: { answers: { 文案: '甲' } } }, '已回答'],
] as const) {
  for (const order of ['event first', 'refusal first']) {
    test(`another window won while this one tried to ${mine}, ${order}: ${outcome}`, async () => {
      const reply = Promise.withResolvers<PermissionResult>()
      const { feed, write, answerQuestion, state } = await asked(ask([copy]), { [methods.respond]: () => reply.promise })
      write('乙')
      const sending = answerQuestion('ask', mine === 'dismiss')
      const refuse = async () => { reply.reject(new Error('already answered')); await sending }
      if (order === 'refusal first') await refuse()
      feed.event({ type: 'permission_resolved', provider: 'claude', requestId: 'ask', resolution: theirs })
      await flush()
      await refuse()
      assert.deepEqual(state().requests.pending, [])
      assert.deepEqual(state().requests.failures, {})
      assert.equal(decisionText(state().requests), outcome)
      assert.ok(!JSON.stringify(state().requests.result).includes('甲'))
    })
  }
}

test('a blank answer to optional questions reads as no answer', async () => {
  const { answerQuestion, state } = await asked(ask([{ ...copy, allowEmpty: true }]))
  await answerQuestion('ask', true)
  assert.equal(decisionText(state().requests), '没有回答')
})

for (const kind of ['question', 'plan', 'tool'] as const) {
  test('a ' + kind + ' without any reply unlocks 15 seconds after the click, and a late reply never touches the next one', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const replies: PromiseWithResolvers<PermissionResult>[] = []
    const request = { ...ask([copy]), kind }
    const { model, write, form, state } = await asked(request, { [methods.respond]: () => {
      const reply = Promise.withResolvers<PermissionResult>()
      replies.push(reply)
      return reply.promise
    } })
    write('甲')
    const before = form()
    const respond = () => model.commands.requests.respond('ask', { behavior: 'allow' })
    const first = respond()
    t.mock.timers.tick(14_999)
    assert.deepEqual(state().requests.submitting, { ask: true })
    t.mock.timers.tick(1)
    assert.deepEqual(state().requests.submitting, {})
    assert.equal(state().requests.failures.ask?.code, 'oa:error.timeout')
    assert.equal(form(), before)
    assert.equal(replies.length, 1)
    const second = respond()
    replies[0]!.reject(new Error('late'))
    await first
    assert.deepEqual(state().requests.submitting, { ask: true })
    assert.deepEqual(state().requests.failures, {})
    t.mock.timers.tick(15_000)
    assert.equal(state().requests.failures.ask?.code, 'oa:error.timeout')
    replies[1]!.resolve({ agentId: id, requestId: 'ask', resolution: { behavior: 'allow' } })
    await second
    assert.deepEqual(state().requests.pending, [])
    assert.deepEqual(state().requests.failures, {})
  })
}

test('another window answers first: the 15 seconds of this one stop with it, and a request under the same id starts afresh', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const reply = Promise.withResolvers<PermissionResult>()
  const { model, feed, write, state } = await asked(ask([copy]), { [methods.respond]: () => reply.promise })
  const turn = () => new Promise(resolve => setImmediate(resolve))
  write('甲')
  const answered = model.commands.requests.answerQuestion('ask', true)
  t.mock.timers.tick(14_000)
  feed.event({ type: 'permission_resolved', provider: 'claude', requestId: 'ask', resolution: { behavior: 'deny' } })
  await turn()
  assert.deepEqual(state().requests.pending, [])
  feed.event({ type: 'permission_requested', provider: 'claude', request: ask([copy]) })
  await turn()
  t.mock.timers.tick(1_000)
  assert.deepEqual(state().requests.failures, {})
  reply.reject(new Error('late'))
  await answered
  assert.deepEqual(state().requests.failures, {})
})

test('已结束的请求释放本次定时器，断线和销毁不再遍历旧请求', async (t) => {
  const { model, feed } = await opened()
  const timers = t.mock.method(globalThis, 'setTimeout')
  const cleared = t.mock.method(globalThis, 'clearTimeout')
  for (const id of ['one', 'two', 'three']) {
    feed.event({ type: 'permission_requested', provider: 'claude', request: { ...ask([copy]), id } })
    await flush()
    await model.commands.requests.answerQuestion(id, true)
  }
  const handles = timers.mock.calls.filter(call => call.arguments[1] === 15_000).map(call => call.result)
  assert.equal(handles.length, 3)
  await model.dispose()
  for (const handle of handles) assert.equal(cleared.mock.calls.filter(call => call.arguments[0] === handle).length, 1)
})

test('a stale success cannot retire a retry, but a native resolution still can', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const first = Promise.withResolvers<PermissionResult>()
  const second = Promise.withResolvers<PermissionResult>()
  const calls = [first, second]
  const { model, state, feed, write, answerQuestion } = await asked(ask([copy]), {
    [methods.respond]: () => calls.shift()!.promise,
  })
  t.after(model.dispose)
  write('first')
  const sent = answerQuestion('ask')
  t.mock.timers.tick(15_000)
  write('second')
  const retry = answerQuestion('ask')
  first.resolve({ agentId: id, requestId: 'ask', resolution: { behavior: 'allow' } })
  await sent
  assert.deepEqual(state().requests.submitting, { ask: true })
  assert.equal(state().requests.forms.get('ask')!.answers[0]!.text, 'second')
  feed.event({ type: 'permission_resolved', provider: 'claude', requestId: 'ask', resolution: { behavior: 'deny' } })
  await flush()
  second.reject(new Error('late'))
  await retry
  assert.deepEqual(state().requests.pending, [])
  assert.deepEqual(state().requests.failures, {})
  assert.equal(decisionText(state().requests), '没有回答')
})

for (const eventFirst of [true, false]) {
  test('两窗同时答，输的一窗保留拒绝原话，先收到已处理 ' + eventFirst, async (t) => {
    const reply = Promise.withResolvers<PermissionResult>()
    const { model, state, feed, write, answerQuestion } = await asked(ask([{ ...copy, isSecret: true }]), {
      [methods.respond]: () => reply.promise,
    })
    t.after(model.dispose)
    write('hidden-answer')
    const sent = answerQuestion('ask')
    const resolve = async () => {
      feed.event({ type: 'permission_resolved', provider: 'claude', requestId: 'ask', resolution: { behavior: 'allow' } })
      await flush()
    }
    if (eventFirst) await resolve()
    const message = 'A response to this permission request is already being submitted'
    reply.reject(Object.assign(new Error(message), { detail: 'hidden-answer' }))
    await sent
    if (!eventFirst) await resolve()
    assert.deepEqual(state().requests.pending, [])
    assert.equal(decisionText(state().requests), '这次回答未被接受 · ' + message)
    assert.ok(!JSON.stringify(state().requests).includes('hidden-answer'))
    feed.event({ type: 'turn_started', provider: 'claude', turnId: 'fresh' })
    await flush()
    assert.equal(decisionText(state().requests), '')
  })
}
