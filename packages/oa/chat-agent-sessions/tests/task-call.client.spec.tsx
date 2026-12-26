// @vitest-environment jsdom
/** The step that started a subagent: what it says of it, and where it leads. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { findInFolded, provideAgentMark } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { zh } from '../../../client/ui-conversation/src/client/locales.ts'
import type { PillTask } from '../src/client/dock/pills.ts'
import { TaskCall, type TaskCallProps } from '../src/client/tasks/TaskCall.tsx'

afterEach(cleanup)

const t = makeTranslate(zh)
const named = { name: 'Explore', description: 'Look around', taskId: 'scout' }

interface Settled { readonly text: string; readonly isError?: boolean; readonly meta?: object; readonly error?: object }

function useDisclosure() {
  const [expanded, setExpanded] = useState(false)
  return { expanded, setExpanded, toggle: () => { setExpanded(was => !was) } }
}

function line(args: object, task: Partial<PillTask> | undefined, settled?: Settled) {
  const tasks = task === undefined ? [] : [{ id: 'scout', kind: 'subagent', title: '', detail: '', status: 'running', ...task }]
  const block = {
    args: PartialArguments.fromText(JSON.stringify(args)),
    ...settled === undefined ? {} : { kind: 'tool-result', isError: false, meta: {}, ...settled, content: [{ type: 'text', text: settled.text }] },
  }
  const props = {
    sessionId: brandString<SessionId>('one'), toolName: 'subagent_task', phase: settled === undefined ? 'call' : 'result', block, t,
    usePills: (select: (facts: object) => unknown) => select({ tasks }), failed: (title: string, reason: string) => `${title} 失败：${reason}`, cutShort: (status: string) => status,
    useDisclosure,
  } as never as TaskCallProps
  return <TaskCall {...props} />
}

const rowOf = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-state]')
const call = (...said: Parameters<typeof line>) => rowOf(render(line(...said)).container)

it('goes on as long as the subagent does, and opens it', async () => {
  const view = vi.fn(() => Promise.resolve())
  const row = call(named, { view }, { text: 'Started' })
  expect(row?.dataset.state).toBe('running')
  expect(row?.textContent).toContain('创建子 agentLook around')
  await act(async () => { fireEvent.click(screen.getByText('Look around')) })
  expect(view).toHaveBeenCalledOnce()
})

it('is marked with the CLI of the conversation it started, once there is one', () => {
  onTestFinished(provideAgentMark(({ sessionId }) => <i data-mark={sessionId} />))
  const markOf = (args: object) => render(line(args, undefined)).container.querySelector<HTMLElement>('[data-mark]')?.dataset.mark
  expect(markOf(named)).toBe('one')
  expect(markOf({ ...named, childSessionId: 'two' })).toBe('two')
})

it('has what came back found only where the line itself shows it, not where it leads elsewhere', () => {
  const { container, rerender } = render(line(named, undefined, { text: 'Started the scout' }))
  act(() => { findInFolded(container, 'the scout') })
  expect(container.textContent).toContain('Started the scout')
  act(() => { findInFolded(container, '') })
  rerender(line(named, { view: () => Promise.resolve() }, { text: 'Started the scout' }))
  act(() => { findInFolded(container, 'the scout') })
  expect(container.textContent).not.toContain('Started the scout')
  act(() => { findInFolded(container, '') })
})

it('stays when the subagent is listed only after the call was drawn', () => {
  const { container, rerender } = render(line(named, undefined, { text: 'Started' }))
  expect(rowOf(container)?.dataset.state).toBe('ok')
  rerender(line(named, { view: () => Promise.resolve() }, { text: 'Started' }))
  expect(rowOf(container)?.dataset.state).toBe('running')
})

it('finds the subagent of DSH by the result of its call', () => {
  const settled = { text: 'started subagent explorer', meta: { kind: 'activation', name: 'explorer' } }
  const stateOf = (task: Partial<PillTask>) => {
    cleanup()
    return call({ description: 'Look around' }, { id: 'session-1', ...task }, settled)?.dataset.state
  }
  expect([stateOf({ name: 'explorer' }), stateOf({ name: 'explorer', status: 'failed' }), stateOf({ name: 'explorer', status: 'completed' })])
    .toEqual(['running', 'error', 'ok'])
  // One of another call, and one nobody named.
  expect([stateOf({ name: 'scout' }), stateOf({})]).toEqual(['ok', 'ok'])
})

it('says why it failed, whether the call did or the subagent later', () => {
  expect(call(named, undefined, { text: 'The file is missing\nmore', isError: true })?.textContent).toContain('Look around 失败：The file is missing')
  cleanup()
  expect(call(named, { status: 'failed' }, { text: 'Started' })?.textContent).toContain('Look around 失败：')
})

it('goes on with a subagent the main conversation was stopped beside, and says so of a call nothing came of', () => {
  const interrupted = { text: '', isError: true, error: { code: 'interrupted' } }
  expect(call(named, { status: 'running' }, interrupted)?.dataset.state).toBe('running')
  cleanup()
  expect(call(named, undefined, interrupted)?.textContent).toContain('Look around · stopped')
})

it('says what cut the subagent short', () => {
  for (const status of ['output-limit', 'blocked', 'stopped'] as const) {
    const row = call(named, { status }, { text: 'Started' })
    expect([row?.dataset.state, row?.textContent]).toEqual(['stopped', expect.stringContaining(`Look around · ${status}`)])
    cleanup()
  }
})

it('says what it is to do while that is still being written, by the first line of the prompt when nothing else tells', () => {
  expect(call({ prompt: 'Read it.\nThen tell.' }, undefined)?.textContent).toContain('Read it.')
})
