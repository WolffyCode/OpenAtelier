// @vitest-environment jsdom
/** The step that started a subagent: what it says of it, and where it leads. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { zh } from '../../../client/ui-conversation/src/client/locales.ts'
import type { PillTask } from '../src/client/dock/pills.ts'
import { TaskCall, type TaskCallProps } from '../src/client/tasks/TaskCall.tsx'

afterEach(cleanup)

const t = makeTranslate(zh)
const named = { name: 'Explore', description: 'Look around', taskId: 'scout' }

interface Settled { readonly text: string; readonly isError?: boolean; readonly meta?: object }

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

it('stays when the subagent is listed only after the call was drawn', () => {
  const { container, rerender } = render(line(named, undefined, { text: 'Started' }))
  expect(rowOf(container)?.dataset.state).toBe('ok')
  rerender(line(named, { view: () => Promise.resolve() }, { text: 'Started' }))
  expect(rowOf(container)?.dataset.state).toBe('running')
})

it('finds the subagent of DSH by the result of its call', () => {
  const row = call({ description: 'Look around' }, { status: 'completed' }, { text: '', meta: { subagentId: 'scout' } })
  expect(row?.dataset.state).toBe('ok')
})

it('says why it failed, whether the call did or the subagent later', () => {
  expect(call(named, undefined, { text: 'The file is missing\nmore', isError: true })?.textContent).toContain('Look around 失败：The file is missing')
  cleanup()
  expect(call(named, { status: 'failed' }, { text: 'Started' })?.textContent).toContain('Look around 失败：')
})

it('says what cut the subagent short', () => {
  const row = call(named, { status: 'output-limit' }, { text: 'Started' })
  expect([row?.dataset.state, row?.textContent]).toEqual(['stopped', expect.stringContaining('Look around · output-limit')])
})

it('says what it is to do while that is still being written, by the first line of the prompt when nothing else tells', () => {
  expect(call({ prompt: 'Read it.\nThen tell.' }, undefined)?.textContent).toContain('Read it.')
})
