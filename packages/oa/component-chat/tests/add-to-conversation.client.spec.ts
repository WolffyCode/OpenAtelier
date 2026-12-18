/** How a conversation's row reads in 「添加到哪个对话」 (S9 七, 过目单 141). */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { choiceLook, type ChoiceWords, type ConversationChoice } from '../src/client/add-to-conversation.ts'

const WORDS: ChoiceWords = { heading: 'Add a.md to which chat', lastUsed: 'Last used', viewing: 'Viewing', cannotTake: 'Can’t take files now', offline: 'Offline' }

function choice(facts: Partial<ConversationChoice> = {}): ConversationChoice {
  return { componentId: brandString<ComponentId>('chat'), title: 'Chat', isLastUsed: false, isViewing: false, canTake: true, isOutOfReach: false, ...facts }
}

describe('a conversation in the chooser', () => {
  it('can be picked while its host is reached and its draft takes files', () => {
    expect(choiceLook(choice(), false, WORDS)).toEqual({})
  })

  it('is listed greyed, with 「不在线」 on its right, while its host is out of reach', () => {
    expect(choiceLook(choice({ isOutOfReach: true, canTake: false }), false, WORDS)).toEqual({ disabled: true, disabledReason: 'Offline' })
  })

  it('keeps the heading and its tag when greyed; the row writes the reason over the tag', () => {
    expect(choiceLook(choice({ isOutOfReach: true, isLastUsed: true }), true, WORDS)).toEqual({
      headingBefore: { label: 'Add a.md to which chat' }, note: 'Last used', noteStyle: 'tag', disabled: true, disabledReason: 'Offline',
    })
  })

  it('says it cannot take files now when reached but busy', () => {
    expect(choiceLook(choice({ canTake: false }), false, WORDS)).toEqual({ disabled: true, disabledReason: 'Can’t take files now' })
  })
})
