import type { ChatModel, ChatState } from '../../model/index.ts'
import { button, element } from '../elements.ts'
import { icon } from '../icons.ts'

import { canSelectProvider, resolveDefaultModel, type ProviderSnapshotEntry } from '../../model/choices/catalog.ts'

export function providerName(entry: ProviderSnapshotEntry) {
  return entry.label || entry.provider
}

function glyph(provider: string) {
  return provider === 'codex' || provider === 'claude' ? provider : 'g-chat'
}

export function providerDisplay({ session, choices }: ChatState) {
  const { agent } = session
  const provider = agent?.provider ?? choices.draft.provider
  if (!provider) return
  const entry = choices.providers?.entries.find(option => option.provider === provider)
  const model = agent ? agent.model : resolveDefaultModel(entry?.models ?? null)?.id ?? null
  return { provider, name: entry ? providerName(entry) : provider, model }
}

export function chooser(model: ChatModel) {
  const menu = element('div', 'picker')
  const trigger = button('选择提供方', 'segment', () => toggle(Boolean(menu.hidden)))
  menu.hidden = true
  function toggle(open: boolean) {
    menu.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
  }
  function update(state: ChatState) {
    const options = state.choices.providers?.entries ?? []
    const selected = providerDisplay(state)
    const strength = state.session.agent?.effectiveThinkingOptionId ?? state.session.agent?.thinkingOptionId
    trigger.disabled = !!state.session.target || state.composer.sending || state.session.connection !== 'oa:ready' || !options.some(canSelectProvider)
    if (trigger.disabled) toggle(false)
    trigger.title = selected ? [selected.name, selected.model, strength].filter(Boolean).join(' · ') : '选择提供方'
    trigger.setAttribute('aria-label', '提供方与模型 ' + trigger.title)
    trigger.replaceChildren()
    if (selected) {
      trigger.append(icon(glyph(selected.provider), 14), element('b', '', selected.model ?? selected.name))
      if (strength) trigger.append(element('span', 'strength', strength))
    } else trigger.append(element('b', '', '选择提供方'))
    trigger.append(icon('chevron-down', 12))
    menu.replaceChildren()
    for (const option of options) {
      if (!canSelectProvider(option)) continue
      const name = providerName(option)
      const row = button(name, 'choice', () => {
        toggle(false)
        model.commands.choices.setProvider(option.provider)
        trigger.focus()
      })
      row.prepend(icon(glyph(option.provider), 16))
      const defaultModel = resolveDefaultModel(option.models ?? null)
      if (defaultModel) {
        row.append(element('span', '', defaultModel.id))
        row.title = name + ' · ' + defaultModel.id
        row.setAttribute('aria-label', row.title)
      }
      row.setAttribute('aria-pressed', String(option.provider === selected?.provider))
      if (option.provider === selected?.provider) row.append(icon('check', 14))
      menu.append(row)
    }
  }
  const root = element('div', 'options', trigger, menu)
  root.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) toggle(false)
  })
  root.onkeydown = (event) => {
    if (event.key === 'Escape') {
      toggle(false)
      trigger.focus()
    }
  }
  return { root, update }
}
