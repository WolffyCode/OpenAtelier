/** An agent's open requests on the approval card and the question panel, and the answers it gets back. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ApprovalPresentationRequest } from '@deepseek-ai/dsh-client-ui-approval/client'
import type { QuestionAnswer } from '@deepseek-ai/dsh-client-ui-user-questions/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, Detail, Pending, RequestId, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import { problemOf, supplierProblemOf } from '../src/client/errors.ts'
import { AgentRequests } from '../src/client/requests.ts'
import { ref, scopeWith, sessionId, translate } from './support/directory.client.ts'

const requestId = brandString<RequestId>('request')
const permission = (detail: Detail, changes: Partial<Pick<Extract<Pending, { kind: 'permission' }>, 'unclear' | 'directoryUnknown'>> = {}): Pending => ({
  kind: 'permission', requestId, toolCallId: 'call', detail,
  options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }], ...changes,
})
const question: Pending = {
  kind: 'question', requestId, questions: [{
    id: 'color', text: 'Which?', choices: [{ id: 'b', label: 'Blue', description: '' }], multiple: false, allowText: true, secret: false, required: true,
  }],
}

function setup() {
  const approve = vi.fn((_session: SessionId, _request: ApprovalPresentationRequest) => Promise.resolve<'allowed-once' | 'rejected'>('allowed-once'))
  const answer = vi.fn((_session: SessionId, _request: { signal: AbortSignal }) =>
    Promise.resolve<QuestionAnswer>({ answers: [{ id: 'color', selected: ['Blue'] }] }))
  const { ctx, conversation } = scopeWith({ approvalRequests: { ask: approve }, questionRequests: { ask: answer } })
  const requests = new AgentRequests(ctx, translate, () => ({ directory: '/started', agent: 'Fixture' }))
  return { approve, answer, conversation, show: (...open: Pending[]) => { requests.update(sessionId, ref, open) } }
}

it('shows where a command runs only when the agent says so', async () => {
  const { approve, conversation, show } = setup()
  show(permission({ kind: 'exec', command: 'ls', cwd: '/there' }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({ command: 'ls', location: { label: 'Runs in:', path: '/there' } })
  await vi.waitFor(() => { expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'permission', optionId: 'yes' }) })
  show()
  show(permission({ kind: 'exec', command: 'ls' }, { directoryUnknown: true }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({
    command: 'ls', location: { label: 'Conversation started in:', path: '/started' }, description: 'Fixture may have changed directory',
  })
  expect(approve.mock.lastCall?.[1].rejectOnly).toBeUndefined()
  show()
  show(permission({ kind: 'exec', command: 'ls' }))
  expect(approve.mock.lastCall?.[1]).not.toHaveProperty('location')
  expect(approve.mock.lastCall?.[1]).not.toHaveProperty('description')
})

it('shows what would be written, and names a file it can show nothing of', () => {
  const { approve, show } = setup()
  show(permission({ kind: 'files', changes: [{ path: '/work/src/note.txt', before: null, after: 'canvas' }] }))
  const asked = approve.mock.lastCall?.[1]
  expect(asked).toMatchObject({
    location: { label: 'File:', path: '/work/src/note.txt' }, changes: [{ path: 'note.txt', oldText: null, newText: 'canvas' }],
  })
  expect(asked).not.toHaveProperty('description')
  show()
  show(permission({ kind: 'files', changes: [
    { path: '/a.txt', diff: '@@ -1 +1 @@\n-one\n+two' }, { path: '/b.txt', movedTo: '/c.txt', diff: '' },
  ] }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({
    changes: [{ path: '/a.txt', oldText: 'one', newText: 'two' }], description: '/b.txt → /c.txt',
  })
  expect(approve.mock.lastCall?.[1]).not.toHaveProperty('location')
})

it('says where a search looks and which files it leaves out', () => {
  const { approve, show } = setup()
  show(permission({ kind: 'search', where: 'contents', query: 'token', path: '/home/.config', glob: '*.json', fileType: 'json' }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({
    command: 'token', location: { label: 'Searches in:', path: '/home/.config' }, description: 'Only files matching *.json\nOnly json files',
  })
  show()
  show(permission({ kind: 'search', where: 'web', query: 'token' }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({ command: 'token' })
  expect(approve.mock.lastCall?.[1]).not.toHaveProperty('location')
})

it('offers refusal alone for a request that cannot be shown whole', async () => {
  const { approve, conversation, show } = setup()
  approve.mockResolvedValueOnce('rejected')
  show(permission({ kind: 'exec', command: 'ls', cwd: '/there' }, { unclear: 'Runs outside the sandbox' }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({ rejectOnly: true, location: { path: '/there' }, description: 'Runs outside the sandbox' })
  await vi.waitFor(() => { expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'permission', optionId: 'no' }) })
})

it('answers a question in the agent\'s ids, and tells it when the user leaves one unanswered', async () => {
  const { answer, conversation, show } = setup()
  show(question)
  await vi.waitFor(() => {
    expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'question', answers: [{ questionId: 'color', choiceIds: ['b'] }] })
  })
  show()
  answer.mockRejectedValueOnce(Object.assign(new Error('closed'), { code: 'ASK_CANCELLED' }))
  show(question)
  await vi.waitFor(() => { expect(conversation.respond).toHaveBeenLastCalledWith(ref, requestId, { kind: 'dismiss' }) })
})

it('says why an agent cannot start, and nothing for one that can', () => {
  const ready = { availability: 'ready', login: 'authenticated' } as AgentEntry
  expect(problemOf(ready, translate)).toBeUndefined()
  expect(problemOf({ ...ready, availability: 'not-connected' }, translate)).toBe('Not connected yet')
  expect(problemOf({ ...ready, availability: 'error', detail: 'broken' }, translate)).toBe('broken')
  expect(problemOf({ ...ready, login: 'required' }, translate)).toBe('This CLI is not signed in. Sign in from a terminal')
})

it('says what is wrong with a connection, and nothing for one that is fine', () => {
  const supplier = { id: brandString<SupplierId>('own'), label: 'Own', official: true, status: 'unavailable' as const, models: [] }
  expect(supplierProblemOf(supplier, translate)).toBeUndefined()
  expect(supplierProblemOf({ ...supplier, problem: 'key-missing' }, translate)).toBe('No key set yet')
})

it('shows a request once while it is open, and withdraws the card when it is gone', () => {
  const { answer, conversation, show } = setup()
  answer.mockReturnValue(new Promise(() => {}))
  show(question)
  show(question)
  expect(answer).toHaveBeenCalledOnce()
  show()
  expect(answer.mock.lastCall?.[1].signal.aborted).toBe(true)
  expect(conversation.respond).not.toHaveBeenCalled()
})
