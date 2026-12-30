import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import { selectedProvider, type ChatViewModel, type ChatState } from '../../model/index.ts'
import { element } from '../elements.ts'
import { icon } from '../icons.ts'
import { canSelectModel, findModel, resolveDefaultModel } from '../../model/choices/catalog.ts'
import { directories } from './directories.ts'
import { familyOf, glyph, modelMenu, providerName } from './models.ts'
import { permissions } from './permissions.ts'

export { providerName }

export function providerDisplay({ session, choices }: ChatState) {
  const { agent } = session
  const provider = agent?.provider ?? selectedProvider(choices)
  if (!provider) return
  const entry = choices.providers?.entries.find(option => option.provider === provider)
  const selection = choices.selection
  const model = selection ? selection.model ?? null
    : agent ? agent.model : resolveDefaultModel(entry?.models?.filter(canSelectModel) ?? null)?.id ?? null
  return { provider, name: entry ? providerName(entry) : provider, model }
}

export function chooser(model: ChatViewModel, chat?: ChatTabCommands) {
  const popup = modelMenu(model)
  const { trigger } = popup
  const folder = directories(model, chat)
  const modes = permissions(model)
  const release = chat && model.commands.choices.bindPreferences?.(chat)
  const root = element('div', 'options', trigger, popup.panel)
  function update(state: ChatState) {
    const { session, choices, composer } = state
    const selected = providerDisplay(state)
    const entry = choices.providers?.entries.find(item => item.provider === selected?.provider)
    const family = entry ? familyOf(entry, state) : selected?.provider ?? ''
    folder.update(state)
    modes.update(state, family)
    trigger.disabled = (!session.target && composer.sending) || !!session.agent?.archivedAt || session.connection !== 'oa:ready'
    if (trigger.disabled) popup.close()
    const label = selected?.model ? findModel(entry?.models ?? [], selected.model)?.label ?? selected.model
      : !selected && !session.target && (choices.loading || (!session.bootstrap && !session.error)) ? '正在检测'
        : !session.agent && choices.loading ? '加载中…'
          : entry?.status === 'ready' ? 'CLI 默认的' : selected?.name ?? '选择提供方'
    const strength = choices.selection?.thinkingOptionId
    trigger.title = [selected?.name, label, strength].filter(Boolean).join(' · ')
    trigger.setAttribute('aria-label', '提供方与模型 ' + trigger.title)
    trigger.replaceChildren(icon(glyph(family), 14), element('b', '', label))
    if (strength) trigger.append(element('span', 'strength', strength))
    trigger.append(icon('chevron-down', 12))
    popup.draw()
  }
  function dispose() {
    release?.()
    popup.close()
    modes.dispose()
    folder.dispose()
  }
  return { root, directory: folder.root, mode: modes.root, plan: modes.plan, openPlan: modes.openPlan, update, dispose }
}
