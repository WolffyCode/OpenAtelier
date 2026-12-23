/** The card of a choice, written by an agent in an `oa-choose` fence. */
import type { ChatCard } from '../../../contract.ts'
import { ChooseCard } from './ChooseCard.tsx'
import { CHOOSE_CARD_ID, readChoice, type Choice } from './model.ts'

/** A question with a few ways to go; taking one sends it as the user's message. */
export const chooseCard: ChatCard<Choice, 'oaChooseCard'> = {
  id: CHOOSE_CARD_ID, locale: 'oaChooseCard', fromFence: { language: 'oa-choose', read: readChoice }, View: ChooseCard,
}
