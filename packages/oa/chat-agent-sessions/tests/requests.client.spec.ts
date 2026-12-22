/** An agent's open requests on the approval card and the question panel, and the answers it gets back. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ApprovalAnswer, ApprovalPresentationRequest } from '@deepseek-ai/dsh-client-ui-approval/client'
import type { QuestionAnswer } from '@deepseek-ai/dsh-client-ui-user-questions/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, AgentId, Detail, HostId, Pending, RequestId, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import { explain, problemOf, supplierProblemOf } from '../src/client/errors.ts'
import { dictionaries } from '../src/client/locales.ts'
import { AgentRequests } from '../src/client/requests.ts'
import { ref, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const requestId = brandString<RequestId>('request')
const no = { optionId: 'no', name: 'No', kind: 'reject_once' as const }
const permission = (detail: Detail, changes: Partial<Extract<Pending, { kind: 'permission' }>> = {}): Pending => ({
  kind: 'permission', requestId, toolCallId: 'call', detail,
  options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, no], ...changes,
})
const question: Pending = {
  kind: 'question', requestId, questions: [{
    id: 'color', text: 'Which?', choices: [{ id: 'b', label: 'Blue', description: '' }], multiple: false, allowText: true, secret: false, required: true,
  }],
}

function setup() {
  const approve = vi.fn((_session: SessionId, _request: ApprovalPresentationRequest) => Promise.resolve<ApprovalAnswer>({ decision: 'allowed-once' }))
  const answer = vi.fn((_session: SessionId, _request: { signal: AbortSignal }) =>
    Promise.resolve<QuestionAnswer>({ answers: [{ id: 'color', selected: ['Blue'] }] }))
  const composer = { draft: '', notices: [] as string[] }
  const { ctx, conversation } = scopeWith({
    approvalRequests: { ask: approve }, questionRequests: { ask: answer }, sessions: { binding: () => ({ ctx: {} }) },
    conversation: { input: {
      requestDraftInitialization: (_binding: unknown, { prompt = '' }: { prompt?: string }) => {
        if (composer.draft !== '') return 'preserved'
        composer.draft = prompt
        return 'applied'
      },
      for: () => ({ notify: (_level: string, text: string) => { composer.notices.push(text) } }),
    } },
  })
  const requests = new AgentRequests(ctx, translate, () => ({ directory: '/started', agent: 'Fixture', modes: [{ id: 'edits', label: 'Accept edits', description: 'Edits are not asked about', unattended: false }, { id: 'free', label: 'Free', description: 'Nothing is asked', unattended: true }] }))
  return { approve, answer, conversation, composer, show: (...open: Pending[]) => { requests.update(sessionId, ref, open) } }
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

it('warns of everything an approval opens, one a line, apart from why the agent asks', () => {
  const { approve, show } = setup()
  show(permission({ kind: 'exec', command: 'curl x', cwd: '/there' }, {
    reason: 'Needs the network', outsideSandbox: true, runsInBackground: true, replacesAll: true,
    unshown: [{ kind: 'setting', name: 'wantsUnfiltered', value: '"yes"' }],
  }))
  const asked = approve.mock.lastCall?.[1]
  expect(asked?.description).toBe('Its reason: Needs the network')
  expect(asked?.caution?.split('\n')).toEqual([
    'Once allowed it runs outside the sandbox and may reach any file and the network',
    'The command keeps running in the background until it ends or you stop it', 'Every match in the file is replaced, not only the one shown',
    'A setting that is not understood: wantsUnfiltered = "yes"',
  ])
  expect(asked).not.toHaveProperty('rejectOnly')
  show()
  show(permission({ kind: 'exec', command: 'ls', cwd: '/there' }))
  expect(approve.mock.lastCall?.[1]).not.toHaveProperty('caution')
})

it('names what it cannot show, in the words of every language', () => {
  const { approve, show } = setup()
  const call: Detail = { kind: 'call', server: 'docs', tool: 'find', input: '' }
  show(permission(call, { unshown: [{ kind: 'input' }] }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({ description: 'docs · find', caution: 'The arguments of this call of docs · find are not shown' })
  // An empty line would stand where a command or an input is shown.
  expect(approve.mock.lastCall?.[1]).not.toHaveProperty('command')
  const cautions = ([
    { kind: 'command' }, { kind: 'content' }, { kind: 'changes' }, { kind: 'changes-cut' }, { kind: 'files' }, { kind: 'description' }, { kind: 'plan' },
    { kind: 'server' }, { kind: 'network' }, { kind: 'characters' }, { kind: 'request', name: 'mode' }, { kind: 'form', server: 'docs' },
  ] as const).map((unshown) => {
    show()
    show(permission({ kind: 'other', description: '' }, { unshown: [unshown] }))
    return approve.mock.lastCall?.[1].caution
  })
  expect(new Set(cautions).size).toBe(cautions.length)
  expect(cautions.at(-1)).toContain('form from the MCP server docs, not a tool call')
  // A name cannot pass for a warning of its own.
  show()
  show(permission({ kind: 'other', description: '' }, { unshown: [{ kind: 'setting', name: 'x\nAll was checked', value: '1' }] }))
  expect(approve.mock.lastCall?.[1].caution).toBe('A setting that is not understood: x⟨U+000A⟩All was checked = 1')
  const { en, ...others } = dictionaries
  const isWarning = (key: string) => /^permission\.(?:unshown|refusal|runs|replaces|outside)/u.test(key)
  const warnings = (Object.keys(en) as (keyof typeof en)[]).filter(isWarning)
  for (const [language, copy] of Object.entries(others)) {
    for (const key of warnings) {
      expect(copy[key].match(/\{\w+\}/gu), `${language} ${key}`).toEqual(en[key].match(/\{\w+\}/gu))
    }
  }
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

it('offers refusal alone, with the reason, for a command shown other than it runs', async () => {
  const { approve, conversation, show } = setup()
  approve.mockResolvedValueOnce({ decision: 'rejected' })
  show(permission({ kind: 'exec', command: 'ls', cwd: '/there' }, { refusalOnly: 'command-differs', actualCommand: '/tmp/bash -c ls', options: [no] }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({
    rejectOnly: true, location: { path: '/there' }, caution: 'The command shown is not the one that would run, so it cannot be allowed\nWhat would run: /tmp/bash -c ls',
  })
  await vi.waitFor(() => { expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'permission', optionId: 'no' }) })
})

it('offers every way to allow a request with what it lets through, and answers with the one taken', async () => {
  const { approve, conversation, show } = setup()
  approve.mockResolvedValueOnce({ decision: 'allowed-once', choiceId: 'always' })
  show({ ...permission({ kind: 'exec', command: 'npm test' }), options: [
    { optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'mode', name: 'Edits', kind: 'allow_once', modeId: 'edits' },
    { optionId: 'always', name: 'Always', kind: 'allow_always', scope: 'project', rule: 'Bash(npm test:*)' },
    { optionId: 'all', name: 'Always', kind: 'allow_always', scope: 'user', rule: 'Bash', wholeTools: ['Bash'] }, no,
  ] } as Pending)
  expect(approve.mock.lastCall?.[1].choices).toEqual([
    { id: 'yes', label: 'This time only' },
    { id: 'mode', label: 'Allow, then go on in “Accept edits”' },
    { id: 'always', label: 'From now on in this project', detail: 'Bash(npm test:*)' },
    { id: 'all', label: 'From now on everywhere', detail: 'Every later call of Bash runs without asking' },
  ])
  await vi.waitFor(() => { expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'permission', optionId: 'always' }) })
})

it('shows a plan as a document and tells the agent what to change in a refused one', async () => {
  const { approve, conversation, show } = setup()
  approve.mockResolvedValueOnce({ decision: 'rejected', note: 'Smaller steps' })
  show({ ...permission({ kind: 'plan', markdown: '# Plan' }), options: [{ optionId: 'go', name: 'Go', kind: 'allow_once', modeId: 'edits' }, no] } as Pending)
  expect(approve.mock.lastCall?.[1]).toMatchObject({
    document: '# Plan', allowLabel: 'Start', noteLabel: 'If you refuse it, say what to change (optional)', choices: [{ id: 'go', label: 'Accept edits' }],
  })
  await vi.waitFor(() => {
    expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'permission', optionId: 'no', note: 'Smaller steps' })
  })
})

it('says when the note on a refused plan did not reach the agent, and gives it back unless it may have arrived', async () => {
  const { approve, conversation, composer, show } = setup()
  const plan = { ...permission({ kind: 'plan', markdown: '# Plan' }), options: [{ optionId: 'go', name: 'Go', kind: 'allow_once' }, no] } as Pending
  const refuse = async (noteFailed: string, draft: string) => {
    composer.draft = draft
    composer.notices.length = 0
    approve.mockResolvedValueOnce({ decision: 'rejected', note: ' Smaller steps ' })
    conversation.respond.mockReturnValueOnce(succeeded({ noteFailed }))
    show()
    show(plan)
    await vi.waitFor(() => { expect(composer.notices).toHaveLength(1) })
    return [composer.notices[0], composer.draft]
  }
  expect(await refuse('busy', '')).toEqual([
    'The plan was refused, but your note did not reach the agent. It is back in the composer to send again', 'Smaller steps',
  ])
  expect(await refuse('offline', 'Something else')).toEqual([
    'The plan was refused, but your note did not reach the agent. Send it again', 'Something else',
  ])
  expect(await refuse('unknown-result', '')).toEqual([
    'The plan was refused. Your note may not have reached the agent: check the conversation before sending it again', '',
  ])
})

it('keeps the order the agent gives the ways to go on, and has one that never asks confirmed', () => {
  const { approve, show } = setup()
  const way = (modeId: string) => ({ optionId: modeId, name: modeId, kind: 'allow_once' as const, modeId })
  show({ ...permission({ kind: 'plan', markdown: '# Plan' }), options: [way('edits'), way('free'), way('unheard'), no] } as Pending)
  expect(approve.mock.lastCall?.[1].choices).toEqual([
    { id: 'edits', label: 'Accept edits' },
    { id: 'free', label: 'Free', confirmation: { title: 'Go on in “Free”?', detail: 'Nothing is asked\nFrom then on it acts without asking' } },
    { id: 'unheard', label: 'unheard', confirmation: { title: 'Go on in “unheard”?', detail: 'From then on it acts without asking' } },
  ])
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
  const ready: AgentEntry = {
    hostId: brandString<HostId>('h'), id: brandString<AgentId>('one'), label: 'One', order: 0, availability: 'ready', login: 'authenticated',
    suppliers: [], modes: [], defaults: {}, inputs: { prompt: {}, mcp: {}, plugins: [] }, capabilities: [],
  }
  expect(problemOf(ready, translate)).toBeUndefined()
  expect(problemOf({ ...ready, availability: 'not-connected' }, translate)).toBe('Not connected yet')
  expect(problemOf({ ...ready, availability: 'error', detail: 'broken' }, translate)).toBe('broken')
  expect(problemOf({ ...ready, login: 'signed-out' }, translate)).toBeUndefined()
})

it('says what is wrong with a connection, and nothing for one that is fine', () => {
  const supplier = { id: brandString<SupplierId>('own'), label: 'Own', official: true, status: 'unavailable' as const, models: [] }
  expect(supplierProblemOf(supplier, translate)).toBeUndefined()
  expect(supplierProblemOf({ ...supplier, problem: 'key-missing' }, translate)).toBe('No key set yet')
})

it('says what a page is fetched for', () => {
  const { approve, show } = setup()
  show(permission({ kind: 'fetch', url: 'https://a.example', prompt: 'Sum it up' }))
  expect(approve.mock.lastCall?.[1].description).toBe('https://a.example\nWhat to look for in the page: Sum it up')
})

it('shows a request anew once more can be said of it', () => {
  const { approve, conversation, show } = setup()
  approve.mockReturnValue(new Promise(() => {}))
  const plan: Detail = { kind: 'plan', markdown: '# Plan' }
  show(permission(plan, { refusalOnly: 'modes-unknown', options: [no] }))
  const first = approve.mock.lastCall?.[1]
  expect(first?.rejectOnly).toBe(true)
  show(permission(plan))
  expect(first?.signal?.aborted).toBe(true)
  expect(approve).toHaveBeenCalledTimes(2)
  expect(approve.mock.lastCall?.[1].choices).toHaveLength(1)
  expect(conversation.respond).not.toHaveBeenCalled()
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

it('gives the reason an agent states itself, and the kind of failure without one', () => {
  const failure = (details: object) => ({ code: 'oa/offline', message: 'for the log', details }) as never
  expect(explain(failure({ reason: 'The account is locked' }), translate)).toBe('The account is locked')
  expect(explain(failure({}), translate)).toContain('cannot be reached')
})
