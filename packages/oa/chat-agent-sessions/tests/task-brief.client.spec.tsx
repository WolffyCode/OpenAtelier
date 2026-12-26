// @vitest-environment jsdom
/** A sender's name comes from the directory. Only its address can open the conversation. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { selectTaskBrief, TaskBrief, type TaskBriefProps } from '../src/client/tasks/TaskBrief.tsx'
import { entryOf, ref, sessionId } from './support/directory.client.ts'

const first = brandString<SessionId>('first')
const second = brandString<SessionId>('second')
const entries = new Map([
  [first, entryOf([], { title: 'Notes', parent: ref })],
  [second, entryOf([], { title: 'Notes', archived: true })],
])
const task = { kind: 'user', isTask: true }

afterEach(cleanup)

function draw(source: object) {
  const matched = selectTaskBrief({ source })
  if (matched === null) throw new Error('Expected an agent message')
  const show = vi.fn(() => Promise.resolve())
  const props: TaskBriefProps = {
    sessionId, matched, show, useEntries: select => select(entries),
    t: (key, params) => key === 'task.sender' ? `From ${String(params?.title)}` : key,
  }
  render(<TaskBrief {...props} />)
  return show
}

it('opens each same-named conversation by address, including an archived one without a parent', () => {
  const one = draw({ ...task, sender: { title: 'Old title', opens: first } })
  const two = draw({ ...task, sender: { title: 'Old title', opens: second } })
  const links = screen.getAllByRole('button', { name: /From Notes/u })
  expect(links).toHaveLength(2)
  expect(links[0]?.textContent).not.toBe(links[1]?.textContent)
  for (const link of links) fireEvent.click(link)
  expect(one).toHaveBeenCalledExactlyOnceWith(first)
  expect(two).toHaveBeenCalledExactlyOnceWith(second)
})

it('keeps ordinary task instructions and unavailable senders static, even with a matching name', () => {
  expect(selectTaskBrief({ source: { kind: 'user' } })).toBeNull()
  draw(task)
  draw({ ...task, sender: { title: 'Notes' } })
  draw({ ...task, sender: { title: 'Former', opens: 'gone' } })
  expect(screen.getByText('task.brief')).toBeTruthy()
  expect(screen.getByText('From Notes')).toBeTruthy()
  expect(screen.getByText('From Former')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})
