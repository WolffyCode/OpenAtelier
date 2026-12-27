// @vitest-environment jsdom
/** The pills above the composer: what each one says, what opens above it, and what is asked of the agent there. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostId, SessionEntry, SessionState, Task, TaskId, TurnId } from '@openatelier/agent-contracts/public'
import { agentPills, type TaskActions } from '../src/client/dock/agent-pills.ts'
import { durationWords } from '../src/client/dock/duration.ts'
import { pillDictionaries } from '../src/client/dock/locales.ts'
import { PillSources } from '../src/client/dock/pill-source.ts'
import { PillDock, type PillDockProps } from '../src/client/dock/PillDock.tsx'
import { goalTime, type NotPutAway, type PillKey, type PillTask } from '../src/client/dock/pills.ts'

afterEach(cleanup)

const session = brandString<SessionId>('one')
const t = makeTranslate(pillDictionaries.zh)
const task = (id: string, more: Partial<Task>): Task => ({
  id: brandString<TaskId>(id), kind: 'subagent', title: id, detail: '', status: 'running', actions: [], ...more,
})

interface Beside {
  readonly children?: readonly PillTask[]
  readonly todos?: readonly { content: string; status: string }[]
  readonly draft?: string
  readonly isAsked?: boolean
}

function dock(state: SessionState, { children = [], todos, draft = '', isAsked = false }: Beside = {}) {
  const done = () => vi.fn(() => Promise.resolve())
  const actions = { view: done(), stop: done(), putAway: done() } satisfies TaskActions
  const say = vi.fn(() => Promise.resolve())
  const editGoal = vi.fn()
  const putAwayEnded = vi.fn((): Promise<readonly NotPutAway[]> => Promise.resolve([]))
  const reported = agentPills(session, state, actions, say)
  const facts = { ...reported, tasks: [...reported.tasks, ...children], putAwayEnded }
  let open: PillKey | undefined
  const props = (): PillDockProps => ({
    sessionId: session, input: { phase: 'plain', draft }, t, editGoal,
    useEntries: () => false, useStates: () => false,
    usePills: (select: (value: typeof facts) => unknown) => select(facts), useStatus: () => isAsked, useProjection: () => todos,
    Mark: ({ sessionId }: { sessionId: string }) => <i data-mark={sessionId} />,
    useOpen: (select: (value: ReadonlyMap<SessionId, PillKey>) => unknown) => select(new Map(open === undefined ? [] : [[session, open]])),
    setOpen: (_session: SessionId, key: PillKey | undefined) => {
      open = key
      view.rerender(<PillDock {...props()} />)
    },
  }) as never
  const view = render(<PillDock {...props()} />)
  const pill = (key: PillKey) => view.container.querySelector<HTMLElement>(`[data-oa-pill=${key}]`)
  const press = (key: PillKey) => { fireEvent.click(pill(key)!) }
  const panel = () => view.container.querySelector<HTMLElement>('[data-oa-pill-panel]')
  return { ...view, pill, press, panel, actions, say, editGoal, putAwayEnded }
}

const pressed = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }

it('shows nothing for a conversation that has none of it', () => {
  expect(dock({}, { todos: [] }).container.childElementCount).toBe(0)
})

it('counts what runs and what failed, and how much is done', () => {
  const { pill } = dock({ tasks: [
    task('a', {}), task('b', { status: 'failed' }), task('c', { status: 'completed' }), task('d', { kind: 'command', status: 'completed' }),
  ] }, { todos: [{ content: 'x', status: 'completed' }, { content: 'y', status: 'pending' }] })
  expect(pill('agents')?.textContent).toBe('1 个子 agent 在跑1 个失败')
  expect(pill('scripts')?.textContent).toBe('1 个脚本')
  expect(pill('todos')?.textContent).toBe('待办 1/2')
  expect(pill('goal')).toBeNull()
})

it('draws each subagent with the CLI of its own conversation, and one without any with that of the conversation it is in', () => {
  const child: PillTask = {
    id: 'two', session: brandString<SessionId>('two'), kind: 'subagent', title: 'two', detail: '', status: 'running',
  }
  const { press, panel } = dock({ tasks: [task('native', {})] }, { children: [child] })
  press('agents')
  expect([...panel()!.querySelectorAll<HTMLElement>('[data-mark]')].map(mark => mark.dataset.mark)).toEqual(['one', 'two'])
})

it('opens one panel at a time, and Escape closes it without reaching the composer', () => {
  const { press, panel } = dock({ tasks: [task('a', {})] }, { todos: [{ content: 'x', status: 'in_progress' }] })
  const outside = vi.fn()
  document.body.addEventListener('keydown', outside, { once: true })
  press('agents')
  expect(panel()?.dataset.oaPillPanel).toBe('agents')
  press('todos')
  expect(panel()?.dataset.oaPillPanel).toBe('todos')
  fireEvent.keyDown(panel()!, { key: 'Escape' })
  expect(panel()).toBeNull()
  expect(outside).not.toHaveBeenCalled()
  press('todos')
  press('todos')
  expect(panel()).toBeNull()
})

it('opens a subagent, stops what runs and puts away what ended, one or all', async () => {
  const { press, panel, actions, putAwayEnded } = dock({ tasks: [
    task('look', { detail: 'Explore · Haiku 5.5', actions: ['follow-task'] }), task('old', { status: 'completed', actions: ['archive-task'] }),
    task('bad', { status: 'failed', actions: ['archive-task'] }), task('serve', { kind: 'command', actions: ['stop-task'] }),
  ] })
  press('agents')
  expect(panel()?.textContent).toContain('Explore · Haiku 5.5')
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '清掉' })[0]!) })
  expect(actions.putAway.mock.calls).toEqual([[session, ['old']]])
  putAwayEnded.mockResolvedValueOnce([{ title: 'bad', reason: 'It is gone' }, { title: 'worse', reason: 'Offline' }])
  await pressed('清掉已完成的子 agent')
  expect(panel()?.textContent).toContain('没清掉：「bad」（It is gone）、「worse」（Offline）')
  // Asked again it says nothing of what went wrong before.
  await pressed('清掉已完成的子 agent')
  expect(panel()?.textContent).not.toContain('没清掉')
  expect(putAwayEnded).toHaveBeenCalledTimes(2)
  await act(async () => { fireEvent.click(screen.getByText('look')) })
  expect(actions.view).toHaveBeenCalledExactlyOnceWith(session, expect.objectContaining({ id: 'look' }))
  press('scripts')
  await pressed('停')
  expect(actions.stop.mock.calls).toEqual([[session, 'serve']])
})

it('says why something could not be done', async () => {
  const { press, panel, actions } = dock({ tasks: [task('serve', { kind: 'command', actions: ['stop-task'] })] })
  actions.stop.mockReturnValue(Promise.reject(new Error('It is gone')))
  press('scripts')
  await pressed('停')
  expect(panel()?.textContent).toContain('It is gone')
})

it('has the goal paused, resumed and ended by command, and changed in the composer', async () => {
  const goal = { command: 'goal', text: 'all pass', usedMs: 60_000, canPause: true } as const
  const running = dock({ goal: { ...goal, phase: 'active', since: Date.now() } })
  running.press('goal')
  expect(running.panel()?.textContent).toContain('进行中的目标用时 1 分 0 秒')
  await pressed('暂停目标')
  await pressed('清除目标')
  expect(running.say.mock.calls).toEqual([[session, '/goal pause'], [session, '/goal clear']])
  await pressed('编辑目标')
  expect(running.editGoal.mock.calls).toEqual([['/goal all pass']])
  cleanup()
  const paused = dock({ goal: { ...goal, phase: 'paused' } }, { draft: 'something' })
  expect(paused.pill('goal')?.textContent).toBe('all pass已暂停')
  paused.press('goal')
  await pressed('恢复目标')
  expect(paused.say.mock.calls).toEqual([[session, '/goal resume']])
  // What the user has written is not replaced.
  await pressed('编辑目标')
  expect(paused.editGoal).not.toHaveBeenCalled()
  cleanup()
  dock({ goal: { ...goal, phase: 'active', since: 0, canPause: false } }).press('goal')
  expect(screen.queryByRole('button', { name: '暂停目标' })).toBeNull()
})

it('sends nothing about the goal while the user is asked something, nor into a turn of an agent that may take it for words', async () => {
  const goal = { command: 'goal', text: 'all pass', phase: 'active', usedMs: 0, since: 0 } as const
  const turn = { id: brandString<TurnId>('turn') }
  const asked = dock({ goal: { ...goal, canPause: true } }, { isAsked: true })
  asked.press('goal')
  await pressed('暂停目标')
  await pressed('清除目标')
  expect(asked.say).not.toHaveBeenCalled()
  cleanup()
  const running = dock({ goal: { ...goal, canPause: false }, turn })
  running.press('goal')
  await pressed('清除目标')
  expect(running.say).not.toHaveBeenCalled()
  cleanup()
  for (const state of [{ goal: { ...goal, canPause: false }, turn: null }, { goal: { ...goal, canPause: true }, turn }]) {
    const free = dock(state)
    free.press('goal')
    await pressed('清除目标')
    expect(free.say.mock.calls).toEqual([[session, '/goal clear']])
    cleanup()
  }
})

it('tells the time in whole seconds, and none where the agent tells none', () => {
  expect([0, 42_900, 113_000, 4_325_000].map(ms => durationWords(ms, t))).toEqual(['1 秒', '42 秒', '1 分 53 秒', '1 小时 12 分 5 秒'])
  const goal = { text: '', phase: 'active', draft: '', clear: () => Promise.resolve() } as const
  const times = [goal, { ...goal, usedMs: 7 }, { ...goal, usedMs: 7, since: 2 }].map(known => goalTime(known, 5))
  expect(times).toEqual([undefined, 7, 10])
})

it('lists the conversations its agent opened beside what the CLI started itself, and puts away what has ended of both', async () => {
  const hostId = brandString<HostId>('host')
  const entry = (id: string, parent?: string, more: Partial<SessionEntry> = {}): [SessionId, SessionEntry] => [brandString<SessionId>(id), {
    ref: { hostId, id: brandString<OaSessionId>(id) },
    ...parent === undefined ? {} : { parent: { hostId, id: brandString<OaSessionId>(parent) } },
    title: `Title ${id}`, archived: false, status: 'idle', ...more,
  } as SessionEntry]
  const entries = new Map([
    entry('one'), entry('done', 'one'), entry('failed', 'one', { status: 'error' }), entry('busy', 'one', { status: 'running' }),
    entry('awaiting', 'one', { isAwaiting: true }), entry('above', 'one'), entry('below', 'above', { status: 'needs-input' }),
    entry('gone', 'one', { archived: true }), entry('of-another', 'two'),
  ])
  const own = [task('native', { status: 'completed', actions: ['archive-task'] }), task('works', {})]
  const still = <T,>(value: T) => ({ getSnapshot: () => value, subscribe: () => () => {} })
  const setArchived = vi.fn((id: SessionId) => id === 'failed' ? Promise.reject(new Error('Offline')) : Promise.resolve())
  const sessions = { entries: still(entries), states: { current: still(new Map([[session, { tasks: own }]])) }, list: { setArchived } }
  const putAway = vi.fn(() => Promise.resolve())
  const actions: TaskActions = { view: vi.fn(), stop: vi.fn(), putAway }
  const facts = new PillSources({} as never, sessions as never, vi.fn(), actions, still([]), vi.fn()).of(session).getSnapshot()
  expect(facts.tasks.flatMap(({ session: child }) => child ?? [])).toEqual(['done', 'failed', 'busy', 'awaiting', 'above'])
  const can = facts.tasks.map(({ id, status, stop, putAway: put }) => [id, status, stop !== undefined, put !== undefined])
  expect(can).toEqual([
    ['native', 'completed', false, true], ['works', 'running', false, false],
    ['done', 'completed', false, true], ['failed', 'failed', false, true], ['busy', 'running', true, false],
    // Between turns it cannot be stopped, and one with something at work below it would take that along.
    ['awaiting', 'running', false, false], ['above', 'completed', false, false],
  ])
  expect(await facts.putAwayEnded?.()).toEqual([{ title: 'Title failed', reason: 'Offline' }])
  expect(setArchived.mock.calls).toEqual([['done', true, 'put-away'], ['failed', true, 'put-away']])
  expect(putAway.mock.calls).toEqual([[session, ['native']]])
})

it('keeps a child in place and reports why detaching failed', async () => {
  const detach = vi.fn(() => Promise.reject(new Error('Offline')))
  const view = vi.fn(() => Promise.resolve())
  const { press } = dock({}, { children: [{ id: 'two', kind: 'subagent', title: 'two', detail: '', status: 'running', view, detach }] })
  press('agents')
  await pressed('变成独立对话')
  expect(detach).not.toHaveBeenCalled()
  await pressed('变成独立对话')
  expect(screen.getByRole('alert').textContent).toBe('Offline')
  expect(view).not.toHaveBeenCalled()
})
