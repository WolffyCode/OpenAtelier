// @vitest-environment jsdom
/** What began a turn in a conversation of DSH's: a task of its main conversation in full, anything else as DSH draws it. */
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { mainConversationOf, TaskTrigger, type TaskTriggerProps } from '../src/client/tasks/TaskTrigger.tsx'

afterEach(cleanup)

const words = (text: string) => ({ type: 'text', text })
const task = [words('Agent /root sent a message: '), words('Look around.'), words('Then tell.')]

function draw(content: readonly object[], source: object, parent?: string): HTMLElement {
  const props = {
    sessionId: 'child', node: { data: { content, source, time: 0 } }, t: (key: string) => key, brief: () => '主对话交给它的事',
    useParent: (select: (value: string | undefined) => unknown) => select(parent),
  } as never as TaskTriggerProps
  return render(<TaskTrigger {...props} />).container
}

it('shows what the main conversation wrote, without what only the model is told', () => {
  const given = draw(task, { kind: 'agent-message', senderSessionId: 'parent' }, 'parent')
  expect(given.textContent).toBe('主对话交给它的事Look around.\n\nThen tell.')
})

it('leaves every other start of a turn to DSH', () => {
  // A subagent's answer in the main conversation, a timer, and a task with a picture.
  expect(draw(task, { kind: 'agent-message', senderSessionId: 'child-two' }).querySelector('[data-turn-trigger]')).not.toBeNull()
  expect(draw(task, { kind: 'schedule' }, 'parent').querySelector('[data-turn-trigger]')).not.toBeNull()
  expect(draw([...task, { type: 'image' }], { kind: 'agent-message', senderSessionId: 'parent' }, 'parent').querySelector('[data-oa-task-brief]')).toBeNull()
})

it('knows a subagent\'s conversation from a side one, which has a parent too', () => {
  const parentId = brandString<SessionId>('parent')
  expect(mainConversationOf({ origin: 'subagent', parentId })).toBe(parentId)
  expect([mainConversationOf({ origin: 'side', parentId }), mainConversationOf(undefined)]).toEqual([undefined, undefined])
})
