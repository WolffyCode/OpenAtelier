/** Remarks of a conversation folded by the conversation assembler, which lets nothing it drew be taken away. */
import { expect, it } from 'vitest'
import { noticeDefinition } from '../src/client/notice/notice.ts'
import { asked, foldedTranscript } from './support/folded-transcript.client.ts'

it('hides a remark that is over once it was drawn, and lists no prompt for it', () => {
  const { transcript, take, chat } = foldedTranscript([noticeDefinition], [asked('one', 1000)])
  const shown = () => {
    const { order, nodes, navigation } = chat()
    return { remarks: order.filter(key => nodes.get(key)?.visibility === 'visible').length, prompts: navigation.items().length }
  }
  const before = shown()
  take(transcript.moving(true))
  expect(shown()).toEqual({ ...before, remarks: before.remarks + 1 })
  take(transcript.moving(false))
  expect(shown()).toEqual(before)
})
