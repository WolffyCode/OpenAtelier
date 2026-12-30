import type { ChatState, ChatViewModel } from '../../model/index.ts'
import {
  canSelectModel, canSelectProvider, findModel, resolveDefaultModel, unavailableReason, unsafe, type ProviderSnapshotEntry,
} from '../../model/choices/catalog.ts'
import { button, element } from '../elements.ts'
import { icon } from '../icons.ts'
import { movePicker } from './navigation.ts'
import { menu } from './menu.ts'

type Cursor = Parameters<typeof movePicker>[1]
type Column = Cursor['column']

export function providerName(entry: ProviderSnapshotEntry) {
  return entry.label || entry.provider
}

/** Paseo derives a provider from its built-in definition, retaining its documentation URL.
 * Compare within this snapshot, including disabled built-ins. Identity and calls always use the original provider. */
export function familyOf(entry: ProviderSnapshotEntry, state: ChatState) {
  if (!entry.docsUrl || entry.source !== 'custom') return entry.provider
  return state.choices.providers?.entries.find(base =>
    base.source === 'builtin' && base.docsUrl === entry.docsUrl)?.provider ?? entry.provider
}

export function glyph(family: string) {
  return family === 'claude' || family === 'codex' ? family : 'g-chat'
}

function groups(state: ChatState) {
  const groups = new Map<string, ProviderSnapshotEntry[]>()
  for (const item of state.choices.providers?.entries ?? []) {
    if (state.session.agent && item.provider !== state.session.agent.provider) continue
    if (!item.enabled && item.description !== unsafe) continue
    const family = familyOf(item, state)
    if (!groups.has(family)) groups.set(family, [])
    groups.get(family)!.push(item)
  }
  return Array.from(groups.values())
}

export function modelMenu(model: ChatViewModel) {
  const actions = model.commands.choices
  const search = element('input', 'choice-filter')
  search.placeholder = '搜模型'
  search.setAttribute('aria-label', search.placeholder)
  let preview: string | undefined
  let reference: string | undefined
  let thinking: string | undefined
  let cursor: Cursor = { column: 'model', index: 0 }
  const popup = menu('选择提供方', 'segment', 'models', () => {
    search.value = ''
    preview = model.getSnapshot().choices.selection?.provider
    reference = undefined
    thinking = undefined
    cursor = { column: 'model', index: 0 }
    draw(true)
  })
  const { panel } = popup
  const columns = {
    cli: element('div', 'choice-column'), provider: element('div', 'choice-column'),
    model: element('div', 'choice-column'), thinking: element('div', 'choice-column'),
  }
  const sections = element('div', 'model-columns', ...Object.values(columns))
  const retry = button('重新检测', 'choice', () => { void actions.refreshProviders() })
  const problem = element('div', 'choice-reason')
  panel.append(sections, problem, retry)

  function draw(focus = false) {
    if (panel.hidden) return
    const state = model.getSnapshot()
    const { choices, session } = state
    const selected = choices.selection
    const groupsByCli = groups(state)
    const group = groupsByCli.find(items => items.some(item => item.provider === preview)) ??
      groupsByCli.find(items => items.some(canSelectProvider)) ?? groupsByCli[0] ?? []
    const entry = group.find(item => item.provider === preview) ?? group.find(canSelectProvider) ?? group[0]
    const provider = entry?.provider
    const same = selected && selected.provider === provider
    const saved = provider && choices.preferences?.providerPreferences?.[provider]
    const offered = entry?.models?.filter(canSelectModel) ?? []
    const all = entry && canSelectProvider(entry) && !offered.length && !session.target
      ? [{ provider: entry.provider, id: '', label: 'CLI 默认的' }] : offered
    const query = search.value.trim().toLowerCase()
    const rows = all.filter(item => [item.label, item.id, ...item.aliases ?? []].some(text => text.toLowerCase().includes(query)))
    const preferred = reference ?? (same ? selected.model : saved && saved.model)
    const target = findModel(rows, preferred || '') ?? resolveDefaultModel(rows)
    const options = target?.thinkingOptions ?? []
    const strength = thinking ?? (same && selected.model === target?.id ? selected.thinkingOptionId
      : target && saved && saved.thinkingByModel?.[target.id]) ?? target?.defaultThinkingOptionId
    const indices = {
      cli: groupsByCli.indexOf(group), provider: entry ? group.indexOf(entry) : -1,
      model: target ? rows.indexOf(target) : -1, thinking: options.findIndex(item => item.id === strength),
    }
    const data = { cli: groupsByCli, provider: group, model: rows, thinking: options }
    const searching = search.matches(':focus')
    const focused = panel.matches(':focus-within')
    function highlight(next: Cursor) {
      const { column, index } = next
      if (column === 'cli' || column === 'provider') {
        const item = column === 'cli' ? groupsByCli[index]?.find(canSelectProvider) ?? groupsByCli[index]?.[0] : group[index]
        if (!item || (column === 'provider' && !canSelectProvider(item))) return
        if (preview !== item.provider) {
          preview = item.provider
          reference = undefined
          thinking = undefined
          search.value = ''
        }
      } else if (column === 'model') {
        reference = rows[index]?.id
        thinking = undefined
      } else thinking = options[index]?.id
      cursor = next
    }
    function pick(next: Cursor) {
      highlight(next)
      if (next.column === 'cli' || next.column === 'provider') {
        // While the default is pending, an explicit ready choice can start immediately.
        if (choices.waitingForDefault && !session.target) {
          const family = groupsByCli[next.index]
          const item = next.column === 'provider' ? group[next.index] : family?.length === 1 ? family[0] : undefined
          if (item && canSelectProvider(item)) actions.setProvider(item.provider)
        }
        cursor = { column: next.column === 'cli' ? 'provider' : 'model', index: 0 }
      } else if (provider && next.column === 'model') {
        const chosen = rows[next.index]
        if (!chosen) return
        void actions.setModel?.(provider, chosen.id)
        if (chosen.thinkingOptions?.length) cursor = { column: 'thinking', index: 0 }
      } else if (provider && target && thinking) {
        if (!same || selected.model !== target.id) void actions.setModel?.(provider, target.id)
        void actions.setThinkingOption?.(thinking)
      }
      draw(true)
    }

    function row(column: Column, index: number, text: string, enabled = true) {
      const item = button(text, 'choice', () => pick({ column, index }))
      item.disabled = !enabled
      item.setAttribute('aria-pressed', String(indices[column] === index))
      item.tabIndex = -1
      columns[column].append(item)
      return item
    }
    const names = { cli: 'CLI', provider: '模型提供方', model: '模型', thinking: '强度' }
    for (const key of Object.keys(columns) as Column[]) {
      columns[key].replaceChildren(element('div', 'choice-caption', names[key]))
    }
    groupsByCli.forEach((items, i) => {
      const family = familyOf(items[0]!, state)
      const name = family === 'claude' ? 'Claude' : family === 'codex' ? 'Codex' : family
      const cli = row('cli', i, name)
      cli.prepend(icon(glyph(family), 15))
      if (!items.some(canSelectProvider)) cli.classList.add('unavailable')
    })
    group.forEach((item, i) => {
      const reason = unavailableReason(item)
      const control = row('provider', i, providerName(item), !reason)
      if (reason) control.append(element('small', 'choice-reason', reason))
    })
    if (all.length >= 8 || search.value) columns.model.append(search)
    for (const [index, item] of rows.entries()) {
      const choice = row('model', index, item.label)
      if (item.isDefault) choice.append(element('span', '', '默认'))
    }
    if (!rows.length && (query || choices.loading)) {
      columns.model.append(element('div', 'choice-caption', query ? '找不到' : '加载中…'))
    }
    options.forEach((item, i) => row('thinking', i, item.label))
    const providerId = session.agent?.provider ?? choices.draft.provider ?? choices.preferences?.provider
    const missing = providerId && !groupsByCli.flat().some(item => item.provider === providerId)
    problem.textContent = choices.error?.message ?? (missing ? '找不到这个模型提供方'
      : !groupsByCli.flat().some(canSelectProvider) && !choices.loading ? '没有可用的 Claude 或 Codex' : '')
    problem.hidden = !problem.textContent
    retry.hidden = problem.hidden && !groupsByCli.flat().some(item => !canSelectProvider(item))
    retry.disabled = !!choices.loading && !choices.providers
    cursor.index = Math.max(indices[cursor.column], 0)
    if (searching && search.isConnected && !focus) search.focus({ preventScroll: true })
    else if (focus || focused) {
      const node = columns[cursor.column].querySelectorAll('button')[cursor.index]
      if (node && !node.disabled) {
        node.focus({ preventScroll: true })
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      } else panel.focus({ preventScroll: true })
    }
    panel.onkeydown = (event) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Enter') {
        if (event.target === retry) return
        event.preventDefault()
        if (event.target === search) pick({ column: 'model', index: 0 })
        else pick(cursor)
        return
      }
      const next = movePicker(data, cursor, { key: event.key, search: event.target === search ? search.value : '' }, indices)
      if (!next) return
      event.preventDefault()
      if (next.column !== cursor.column) cursor = next
      else highlight(next)
      draw(true)
    }
  }
  search.oninput = (event) => { if (!(event as InputEvent).isComposing) draw() }
  return { ...popup, draw }
}
