// @vitest-environment jsdom
/** The pills above the composer: what each one says, what opens above it, and what is asked of the agent there. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionState, Task, TaskId, TurnId } from '@openatelier/agent-contracts/public'
import { agentPills, type TaskActions } from '../src/client/dock/agent-pills.ts'
import { durationWords } from '../src/client/dock/duration.ts'
import { pillDictionaries } from '../src/client/dock/locales.ts'
import { PillDock, type PillDockProps } from '../src/client/dock/PillDock.tsx'
import { goalTime, type PillKey } from '../src/client/dock/pills.ts'

afterEach(cleanup)

const session = brandString<SessionId>('one')
const t = makeTranslate(pillDictionaries.zh)
const task = (id: string, more: Partial<Task>): Task => ({
  id: brandString<TaskId>(id), kind: 'subagent', title: id, detail: '', status: 'running', actions: [], ...more,
})

interface Beside { readonly todos?: readonly { content: string; status: string }[]; readonly draft?: string; readonly isAsked?: boolean }

function dock(state: SessionState, { todos, draft = '', isAsked = false }: Beside = {}) {
  const done = () => vi.fn(() => Promise.resolve())
  const actions = { view: done(), stop: done(), putAway: done() } satisfies TaskActions
  const say = vi.fn(() => Promise.resolve())
  const editGoal = vi.fn()
  const facts = agentPills(session, state, actions, say)
  let open: PillKey | undefined
  const props = (): PillDockProps => ({
    sessionId: session, input: { phase: 'plain', draft }, t, editGoal,
    usePills: (select: (value: typeof facts) => unknown) => select(facts), useCli: () => 'claude', useStatus: () => isAsked, useProjection: () => todos,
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
  return { ...view, pill, press, panel, actions, say, editGoal }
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
  const { press, panel, actions } = dock({ tasks: [
    task('look', { detail: 'Explore · Haiku 5.5', actions: ['follow-task'] }), task('old', { status: 'completed', actions: ['archive-task'] }),
    task('bad', { status: 'failed', actions: ['archive-task'] }), task('serve', { kind: 'command', actions: ['stop-task'] }),
  ] })
  press('agents')
  expect(panel()?.textContent).toContain('Explore · Haiku 5.5')
  await pressed('清掉已完成的子 agent')
  expect(actions.putAway.mock.calls).toEqual([[session, 'old'], [session, 'bad']])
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
