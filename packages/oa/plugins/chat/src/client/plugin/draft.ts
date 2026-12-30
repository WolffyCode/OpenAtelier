import type { TabRecord } from '@openatelier/frontend-canvas'
import { draftAttachments, draftFields, draftInput, draftMessages, messageField } from '@openatelier/contracts-backend'
import type { Json } from '@openatelier/contracts-plugin'
import type { ChatState } from '../model/index.ts'
import { savedChoices, savedFailure, savedFirst, savedMessage, uploaded } from '../model/draft.ts'

function positionOf(item: Json) {
  const isPlaced = item && typeof item === 'object' && !Array.isArray(item) && typeof item.position === 'number'
  return isPlaced ? { position: item.position as number } : {}
}

export function draft(tab: TabRecord) {
  const fields = tab.state ?? {}
  const input = draftInput(fields)
  // The persisted tab id survives reopening. A copy has its own first-message identity.
  return {
    hostId: tab.hostId, target: tab.target, draftId: tab.id,
    inputId: input?.id, text: input?.text ?? '',
    attachments: draftAttachments(fields).flatMap(item => uploaded([item]).map(file => ({ ...file, ...positionOf(item) }))),
    failure: savedFailure(fields.failure), kept: draftMessages(fields).flatMap(([id, message]) => savedMessage(id, message) ?? []),
    ...(!tab.target && { ...savedChoices(fields), first: savedFirst(fields.first) }),
  }
}

export function savedDraft({ session, composer, choices }: ChatState): TabRecord['state'] {
  const { text, error, inputId } = composer
  const attachments = composer.attachments.flatMap(({ attachment, position }) =>
    uploaded([attachment]).map(file => ({ ...file, position })))
  const messages = composer.kept.map(({ id, active, reason, ...message }) => [messageField(id), message])
  const state = {
    ...(!session.target && { ...savedChoices(choices.draft), ...(composer.first.length && { first: composer.first }) }),
    ...(inputId && draftFields({ id: inputId, text }, attachments)), ...Object.fromEntries(messages),
    ...(error && { failure: { name: error.name, ...(error.code && { code: error.code }) } }),
  }
  return Object.keys(state).length ? state : undefined
}

export function changed(old: ChatState, state: ChatState) {
  return old.composer.inputId !== state.composer.inputId ||
    old.composer.text !== state.composer.text || old.composer.kept !== state.composer.kept ||
    old.composer.first !== state.composer.first || old.composer.error !== state.composer.error ||
    old.composer.attachments !== state.composer.attachments || old.choices.draft !== state.choices.draft ||
    old.session.target !== state.session.target
}
