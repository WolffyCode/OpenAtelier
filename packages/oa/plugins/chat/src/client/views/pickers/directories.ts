import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { ChatState, ChatViewModel, ChoiceSource } from '../../model/index.ts'
import { isBlank } from '../../model/composer/index.ts'
import { button, element } from '../elements.ts'
import { icon } from '../icons.ts'
import { menu } from './menu.ts'

export function directories(model: ChatViewModel, tab?: Pick<ChatTabCommands, 'suggestDirectories'>) {
  const search = element('input', 'choice-filter')
  search.placeholder = '搜索目录'
  search.setAttribute('aria-label', search.placeholder)
  const list = element('div', 'directory-list')
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const popup = menu('选择目录', 'location', 'folders', () => {
    search.value = ''
    search.focus()
    void suggest()
  }, () => { generation++; clearTimeout(timer) })
  const managed = button('只聊天 · 不放项目', 'choice', () => choose({ kind: 'managed_directory' }))
  popup.panel.append(search, list, managed)
  const { trigger } = popup
  const root = element('div', 'directory-picker', trigger, popup.panel)
  function choose(source: ChoiceSource) {
    model.commands.choices.setSource?.(source)
    popup.close(true)
  }
  async function suggest() {
    const owner = ++generation
    const query = search.value
    const { preferences, source } = model.getSnapshot().choices
    const recent = preferences?.recentDirectories ?? []
    const current = source?.kind === 'directory' ? [source.path] : []
    function display(paths: string[], message?: string) {
      if (owner !== generation) return
      list.replaceChildren()
      const groups = new Map<string, string[]>()
      for (const path of new Set(paths)) {
        const parent = path.slice(0, path.lastIndexOf('/')) || '/'
        if (!groups.has(parent)) groups.set(parent, [])
        groups.get(parent)!.push(path)
      }
      for (const [parent, children] of groups) {
        list.append(element('div', 'choice-caption', parent))
        for (const path of children) {
          const row = button(path.split('/').at(-1) || path, 'choice', () => choose({ kind: 'directory', path }))
          row.title = path
          row.setAttribute('aria-pressed', String(path === current[0]))
          list.append(row)
        }
      }
      if (message) list.append(element('div', 'choice-reason', message))
    }
    const known = query ? [] : [...current, ...recent]
    display(known)
    if (!tab) return
    try {
      const result = await tab.suggestDirectories({ query, limit: 30 })
      const paths = result.entries.filter(item => item.kind === 'directory').map(item => item.path)
      display([...known, ...paths], result.error ?? undefined)
    } catch (error) {
      display(known, error instanceof Error ? error.message : String(error))
    }
  }
  search.oninput = (event) => {
    generation++
    clearTimeout(timer)
    list.replaceChildren()
    if (!(event as InputEvent).isComposing) timer = setTimeout(() => void suggest(), 250)
  }
  popup.panel.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return
    const rows = Array.from(list.querySelectorAll('button'))
    if (event.key === 'Enter' && event.target === search) {
      event.preventDefault()
      rows[0]?.click()
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = [search, ...rows, managed]
    const next = items.findIndex(item => item === event.target) + (event.key === 'ArrowDown' ? 1 : -1)
    items[next]?.focus()
  })
  function update(state: ChatState) {
    const { choices, session, composer } = state
    root.hidden = !isBlank(state)
    trigger.disabled = session.connection !== 'oa:ready' || composer.sending
    if (root.hidden || trigger.disabled) popup.close()
    const source = choices.source
    const cwd = source?.kind === 'managed_directory' ? '只聊天 · 不放项目' : source?.path ?? session.bootstrap?.workspace?.cwd
    trigger.title = cwd ?? '选择目录'
    trigger.replaceChildren(icon('folder'), cwd?.split('/').at(-1) || trigger.title, icon('chevron-down', 12))
    managed.setAttribute('aria-pressed', String(source?.kind === 'managed_directory'))
  }
  return { root, update, dispose: popup.close }
}
