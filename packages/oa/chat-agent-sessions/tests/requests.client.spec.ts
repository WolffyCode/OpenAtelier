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

function setup(modeId?: string, addedServers: readonly string[] = []) {
  const openResource = vi.fn()
  const approve = vi.fn((_session: SessionId, _request: ApprovalPresentationRequest) => Promise.resolve<ApprovalAnswer>({ decision: 'allowed-once' }))
  const answer = vi.fn((_session: SessionId, _request: { signal: AbortSignal }) =>
    Promise.resolve<QuestionAnswer>({ answers: [{ id: 'color', selected: ['Blue'] }] }))
  const composer = { draft: '', notices: [] as string[], ends: new Set<string | undefined>() }
  const { ctx, conversation } = scopeWith({
    sidebarRight: { openResource },
    approvalRequests: { ask: approve }, questionRequests: { ask: answer }, sessions: { binding: () => ({ ctx: {} }) },
    conversation: { input: {
      requestDraftInitialization: (_binding: unknown, { prompt = '' }: { prompt?: string }) => {
        if (composer.draft !== '') return 'preserved'
        composer.draft = prompt
        return 'applied'
      },
      for: () => ({ notify: (_level: string, text: string, until?: string) => {
        composer.notices.push(text)
        composer.ends.add(until)
      } }),
    } },
  })
  const requests = new AgentRequests(ctx, translate, () => ({ directory: '/started', agent: 'Fixture', addedServers, ...modeId === undefined ? {} : { modeId }, modes: [{ id: 'edits', label: 'Accept edits', detail: 'Edits are not asked about', unattended: false }, { id: 'free', label: 'Free', detail: 'Nothing is asked', unattended: true }] }))
  const show = (...open: Pending[]): void => { requests.update(sessionId, ref, open) }
  return { approve, openResource, answer, conversation, composer, planReviews: requests.planReviews, show }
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
  show(permission({ kind: 'files', changes: [{ path: '/started/src/note.txt', before: null, after: 'canvas' }] }))
  const asked = approve.mock.lastCall?.[1]
  expect(asked).toMatchObject({
    location: { label: 'File:', path: '/started/src/note.txt' }, changes: [{ path: 'note.txt', oldText: null, newText: 'canvas' }],
  })
  expect(asked).not.toHaveProperty('description')
  show()
  show(permission({ kind: 'files', changes: [
    { path: '/a.txt', diff: '@@ -1 +1 @@\n-one\n+two' }, { path: '/b.txt', movedTo: '/c.txt', diff: '' },
  ] }))
  expect(approve.mock.lastCall?.[1]).toMatchObject({
    changes: [{ path: '/a.txt', oldText: 'one', newText: 'two' }], description: 'This is outside the project\n/b.txt → /c.txt',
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
    { id: 'mode', label: 'Allow, then go on in “Accept edits”', detail: 'Edits are not asked about' },
    { id: 'always', label: 'From now on in this project', rule: 'Bash(npm test:*)' },
    { id: 'all', label: 'From now on', detail: 'Later calls of Bash run without asking, whatever their arguments' },
  ])
  await vi.waitFor(() => { expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'permission', optionId: 'always' }) })
})

it('says which files of a change are outside the project', () => {
  const { approve, show } = setup()
  const change = (path: string, movedTo?: string) => ({ path, before: 'a', after: 'b', ...movedTo === undefined ? {} : { movedTo } })
  const said = (...changes: ReturnType<typeof change>[]) => {
    show()
    show(permission({ kind: 'files', changes }))
    return approve.mock.lastCall?.[1].description
  }
  expect(said(change('/started/src/a.ts'))).toBeUndefined()
  expect(said(change('src/a.ts'))).toBeUndefined()
  // Beside it, with a name that begins the same.
  expect(said(change('/started-too/a.ts'))).toBe('This is outside the project')
  expect(said(change('/started/../a.ts'))).toBe('This is outside the project')
  expect(said(change('/started/a.ts', '/elsewhere/a.ts'))).toBe('This is outside the project')
  expect(said(change('/started/a.ts'), change('/elsewhere/b.ts'))).toBe('Outside the project: /elsewhere/b.ts')
  expect(said(change('/started/a.ts'), change('/elsewhere/b.ts', '/started/b.ts'))).toBe('Outside the project: /elsewhere/b.ts → /started/b.ts')
})

it('shows a plan as a document and tells the agent what to change in a refused one', async () => {
  const { approve, openResource, conversation, show } = setup()
  approve.mockResolvedValueOnce({ decision: 'rejected', note: 'Smaller steps' })
  show({ ...permission({ kind: 'plan', markdown: '# Plan' }), options: [{ optionId: 'go', name: 'Go', kind: 'allow_once', modeId: 'edits' }, no] } as Pending)
  expect(approve.mock.lastCall?.[1]).toMatchObject({
    document: '# Plan', allowLabel: 'Start', noteLabel: 'If you refuse it, say what to change (optional)', choices: [{ id: 'go', label: 'Accept edits', detail: 'Accept edits: Edits are not asked about' }],
  })
  approve.mock.lastCall?.[1].onOpenDocument?.()
  expect(openResource).toHaveBeenCalledWith(expect.stringContaining('dsh-resource://plan-review/'), {
    origin: sessionId,
  })
  await vi.waitFor(() => {
    expect(conversation.respond).toHaveBeenCalledWith(ref, requestId, { kind: 'permission', optionId: 'no', note: 'Smaller steps' })
  })
})

it('keeps the text of a waiting plan under the address its card opens, until it is answered', () => {
  const { approve, openResource, planReviews, show } = setup()
  const plan = (markdown: string) => permission({ kind: 'plan', markdown })
  show(plan('# Plan'))
  approve.mock.lastCall?.[1].onOpenDocument?.()
  const address = openResource.mock.lastCall?.[0] as string
  expect(planReviews.getSnapshot().get(address)).toEqual({ title: 'Go ahead with this plan?', markdown: '# Plan' })
  // The same request read again, as after the canvas was switched or the window reloaded.
  show()
  expect(planReviews.getSnapshot().size).toBe(0)
  show(plan('# Plan'))
  expect(planReviews.getSnapshot().get(address)?.markdown).toBe('# Plan')
  show(permission({ kind: 'exec', command: 'ls' }))
  expect(planReviews.getSnapshot().size).toBe(0)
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
  // None of them goes away before the user saw it.
  expect([...composer.ends]).toEqual(['seen'])
})

it('says where an agent stands that did not get into the mode a plan was approved with', async () => {
  const { approve, conversation, composer, show } = setup()
  const way = (modeId: string) => ({ optionId: modeId, name: modeId, kind: 'allow_once' as const, modeId })
  const plan = { ...permission({ kind: 'plan', markdown: '# Plan' }), options: [way('edits'), no] } as Pending
  const told = async (modeNotSet: { modeId?: string; isStopped: boolean }) => {
    composer.notices.length = 0
    approve.mockResolvedValueOnce({ decision: 'allowed-once', choiceId: 'edits' })
    conversation.respond.mockReturnValueOnce(succeeded({ modeNotSet }))
    show()
    show(plan)
    await vi.waitFor(() => { expect(composer.notices).toHaveLength(1) })
    return composer.notices[0]
  }
  expect(await told({ modeId: 'free', isStopped: true })).toBe(
    'The plan was approved, but the switch to “Accept edits” failed, so it was stopped. It is in “Free” now: change the mode before you send anything',
  )
  expect(await told({ isStopped: false })).toBe(
    'The plan was approved, but the switch to “Accept edits” failed and it could not be stopped. Press Stop now. It is not clear which mode it is in now: check before you send anything',
  )
})

it('keeps the order the agent gives the ways to go on, and has one that never asks confirmed', () => {
  const { approve, show } = setup()
  const way = (modeId: string) => ({ optionId: modeId, name: modeId, kind: 'allow_once' as const, modeId })
  show({ ...permission({ kind: 'plan', markdown: '# Plan' }), options: [way('edits'), way('free'), way('unheard'), no] } as Pending)
  expect(approve.mock.lastCall?.[1].choices).toEqual([
    { id: 'edits', label: 'Accept edits', detail: 'Accept edits: Edits are not asked about' },
    {
      id: 'free', label: 'Free', detail: 'Free: Nothing is asked',
      confirmation: { title: 'Go on in “Free”?', detail: 'Nothing is asked\nFrom then on it acts without asking' },
    },
    { id: 'unheard', label: 'unheard', confirmation: { title: 'Go on in “unheard”?', detail: 'From then on it acts without asking' } },
  ])
})

it('has a plan go on in the mode chosen before it, one that acts without asking as well', () => {
  const way = (modeId: string) => ({ optionId: modeId, name: modeId, kind: 'allow_once' as const, modeId })
  const preselected = (modeId: string | undefined, detail: Detail) => {
    const { approve, show } = setup(modeId)
    show({ ...permission(detail), options: [way('careful'), way('edits'), way('free'), no] } as Pending)
    return approve.mock.lastCall?.[1].choices?.filter(choice => choice.isPreselected).map(({ id }) => id)
  }
  const plan: Detail = { kind: 'plan', markdown: '# Plan' }
  expect(preselected('edits', plan)).toEqual(['edits'])
  expect(preselected('free', plan)).toEqual(['free'])
  expect(preselected(undefined, plan)).toEqual([])
  expect(preselected('edits', { kind: 'exec', command: 'ls', cwd: '/there' })).toEqual([])
})

it('confirms a plan\'s way into a mode that never asks, unless the user works in it already', () => {
  const way = (modeId: string) => ({ optionId: modeId, name: modeId, kind: 'allow_once' as const, modeId })
  const confirmed = (modeId: string) => {
    const { approve, show } = setup(modeId)
    show({ ...permission({ kind: 'plan', markdown: '# Plan' }), options: [way('edits'), way('free'), no] } as Pending)
    return approve.mock.lastCall?.[1].choices?.filter(choice => choice.confirmation !== undefined).map(({ id }) => id)
  }
  expect([confirmed('edits'), confirmed('free')]).toEqual([['free'], []])
})

it('offers to keep an MCP tool allowed, and not for good where the agent could only forget it', () => {
  const call: Detail = { kind: 'call', server: 'docs', tool: 'find', input: '' }
  const tool = 'docs · find'
  const keeping = { name: 'Always', kind: 'allow_always' as const, rule: tool, wholeTools: [tool] }
  const options = [
    { optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { ...keeping, optionId: 'here', scope: 'session' },
    { ...keeping, optionId: 'always', scope: 'user', needsOwnServer: true }, no,
  ]
  const asked = (addedServers: readonly string[]) => {
    const { approve, show } = setup(undefined, addedServers)
    show({ ...permission(call, { unshown: [{ kind: 'input' }] }), options } as Pending)
    return approve.mock.lastCall![1]
  }
  const own = asked(['other'])
  const detail = `Later calls of ${tool} run without asking, whatever their arguments`
  expect(own.choices?.map(({ id, detail: said }) => [id, said])).toEqual([['yes', undefined], ['here', detail], ['always', detail]])
  expect(own.caution).toBe(`The arguments of this call of ${tool} are not shown`)
  expect(asked(['docs']).choices?.map(({ id }) => id)).toEqual(['yes', 'here'])
})

it('never opens with a lasting approval chosen, wherever the agent lists it', () => {
  const lasting = { optionId: 'always', name: 'Always', kind: 'allow_always' as const, scope: 'session' as const, rule: 'Bash(ls:*)' }
  const once = { optionId: 'yes', name: 'Yes', kind: 'allow_once' as const }
  const edits = { ...once, optionId: 'edits', modeId: 'edits' }
  const opensWith = (detail: Detail, ...options: readonly (typeof lasting | typeof once)[]) => {
    const { approve, show } = setup('edits')
    show({ ...permission(detail), options: [...options, no] } as Pending)
    const { choices = [] } = approve.mock.lastCall![1]
    return (choices.find(choice => choice.isPreselected) ?? choices[0])?.id
  }
  const command: Detail = { kind: 'exec', command: 'ls', cwd: '/there' }
  expect(opensWith(command, once, edits, lasting)).toBe('yes')
  expect(opensWith(command, lasting, once)).toBe('yes')
  expect(opensWith({ kind: 'plan', markdown: '# Plan' }, lasting, once, edits)).toBe('edits')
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
  expect(problemOf({ ...ready, availability: 'unreachable' }, translate)).toBe('Cannot be reached')
  expect(problemOf({ ...ready, availability: 'unreachable', unreachable: 'leaving' }, translate))
    .toBe('Cannot be reached: the earlier one has not ended yet. Check again in a minute')
})

it('says what is wrong with a connection, and nothing for one that is fine', () => {
  const supplier = { id: brandString<SupplierId>('own'), label: 'Own', official: true, status: 'unavailable' as const, models: [] }
  expect(supplierProblemOf(supplier, translate)).toBeUndefined()
  expect(supplierProblemOf({ ...supplier, problem: 'key-missing' }, translate)).toBe('No key set yet')
  expect(supplierProblemOf({ ...supplier, problem: 'command-failed' }, translate)).toMatch(/did not answer/u)
  expect(supplierProblemOf({ ...supplier, problem: 'directory-mismatch' }, translate)).toMatch(/directory is not the one/u)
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
  const keyRisk = { handsOn: [{ file: '/work/.codex/config.toml', settings: ['mcp_servers.x.env_vars', 'features.plugins'] }], unreadable: ['/work/app/.codex/config.toml'] }
  expect(explain(failure({ keyRisk }), translate).split('\n').slice(1)).toEqual([
    'mcp_servers.x.env_vars, features.plugins in /work/.codex/config.toml',
    '/work/app/.codex/config.toml cannot be read, so it is not known whether it does',
    'Remove or correct these and send again, or switch to your own Codex account',
  ])
  expect(explain(failure({}), translate)).toContain('cannot be reached')
})
