// @vitest-environment jsdom
/** Where a conversation went back or took another model. */
import { beforeEach, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@openatelier/agent-contracts/public'
import { ConversationMarks, type Mark } from '../src/client/directory/marks.ts'

const session = brandString<SessionId>('s1')
const message = (id: string) => brandString<MessageId>(id)
const model = (after: string, name: string): Mark => ({ kind: 'model', after: message(after), model: name })

beforeEach(() => { localStorage.clear() })

it('keeps the changes across a reload, the last choice of a model at one place alone', () => {
  const marks = new ConversationMarks()
  marks.add(session, model('one', 'Large'))
  marks.add(session, model('one', 'Small'))
  expect(new ConversationMarks().after(session, message('one'))).toEqual([model('one', 'Small')])
  expect(marks.after(session, message('two'))).toEqual([])
})

it('drops the changes after messages that left, and puts all back when going back failed', () => {
  const marks = new ConversationMarks()
  marks.add(session, model('two', 'Large'))
  const rewind: Mark = { kind: 'rewind', after: message('one'), turns: 1, withFiles: false }
  const undo = marks.add(session, rewind, [message('two')])
  expect(marks.after(session, message('two'))).toEqual([])
  expect(marks.after(session, message('one'))).toEqual([rewind])
  undo()
  expect(marks.after(session, message('two'))).toEqual([model('two', 'Large')])
  expect(marks.after(session, message('one'))).toEqual([])
})
