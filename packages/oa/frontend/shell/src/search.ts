import { element as el, icon, matchItems, menu, type Key, type SearchItem } from '@openatelier/frontend-ui-base'
import type { AgentHistory, Args, methods } from '@openatelier/contracts-backend'
import type { TabRecord } from '@openatelier/frontend-canvas'
import { button, type Panels } from './panel.ts'
import type { Board } from './layout.ts'

export type Action = {
  id: `oa:${string}`
  label: string
  run(): void
  key?: Key
  hint?: string
  glyph?: string
}
export type Candidate = SearchItem & {
  glyph: string
  hint?: string
  child?: boolean
  choose(node: HTMLElement): void
}
export type SearchGroup = { label: string; items(): Candidate[] }
type SearchHost = {
  hostId?: () => string
  memory: { group: number; query: string }
  panels: Panels
  board(): Board
  history?: (options: Args<typeof methods.history>[0]) => Promise<AgentHistory>
  actions: Action[]
  extensions: SearchGroup[]
  glyph(kind: string): string
  title(tab: TabRecord): string
  open(agent: AgentHistory['entries'][number]['agent'], tab?: TabRecord, separate?: boolean): void
  reveal(cardId: string, tabId?: string): void
}

/** Match spans retain the source UTF-16 positions, including polyphonic initials. */
function highlight(text: string, ranges: readonly { start: number; end: number }[], css: string) {
  const span = el('span', css)
  let end = 0
  for (const range of ranges) {
    span.append(text.slice(end, range.start), el('span', 'oa-find-match', text.slice(range.start, range.end)))
    end = range.end
  }
  span.append(text.slice(end))
  return span
}

export function search(host: SearchHost, first = 0, destination?: TabRecord, anchor?: HTMLElement) {
  const { panels } = host
  const entries: Candidate[] = []
  const input = el('input', 'oa-find-input')
  input.placeholder = '搜索'
  input.setAttribute('aria-label', '搜索')
  const tabs = el('div', 'oa-find-tabs')
  tabs.setAttribute('role', 'tablist')
  const results = el('div', 'oa-find-results')
  const hint = el('span', 'oa-find-fieldHint', el('kbd', 'oa-find-key', 'Tab'), '切换页签')
  const field = el('div', 'oa-find-field', icon('general/search'), input, hint)
  const footer = el('footer', 'oa-find-footer', el('span', 'oa-find-footerKeys', '↑↓ 选择　↩ 打开　Esc 关闭'))
  const retry = button('重试', () => { void readPage() }, undefined, 'oa-retry')
  const message = el('span')
  const failure = el('div', 'oa-find-failure', message, retry)
  failure.setAttribute('role', 'alert')
  const box = el('section', anchor ? 'oa-panel' : 'oa-find-panel', field, tabs, results, failure, footer)
  box.dataset.oaSearch = ''
  if (anchor) {
    tabs.hidden = true
    hint.hidden = true
    input.placeholder = '搜索会话'
    box.style.height = 'min(560px, 100dvh - 86px)'
    box.prepend(el('header', '', '会话', button('关闭', panels.close, 'general/close')))
  }
  const signal = panels.open('oa:app.search', box, anchor)
  function cards(): Candidate[] {
    return host.board().canvas.cards.flatMap((card) => {
      const title = card.name || card.tabs.map(host.title).join('、')
      const parent: Candidate = {
        keys: { title, subtitle: card.tabs.length + ' 个页签' }, glyph: 'stack-cards',
        choose() { panels.close(); host.reveal(card.id) },
      }
      if (card.tabs.length === 1) return [parent]
      return [parent, ...card.tabs.map(tab => ({
        keys: { title: host.title(tab), subtitle: title }, glyph: host.glyph(tab.kind), child: true,
        choose() { panels.close(); host.reveal(card.id, tab.id) },
      }))]
    })
  }
  function commands(): Candidate[] {
    return host.actions.map(action => ({
      keys: { title: action.label }, glyph: action.glyph ?? 'general/command', hint: action.hint,
      choose() { panels.close(); action.run() },
    }))
  }
  const groups: SearchGroup[] = [
    ...host.history ? [{ label: '对话', items: () => entries }] : [],
    { label: '卡片', items: cards },
    ...host.extensions,
    { label: '命令', items: commands },
  ]
  let group = first
  if (!anchor && !destination) input.value = host.memory.query
  let cursor = 0
  let rows: HTMLElement[] = []
  let loading = '正在读取对话…'
  let truncated = false
  let failed = false
  function select(index: number) {
    if (!rows.length) return
    cursor = (index + rows.length) % rows.length
    rows.forEach((row, i) => row.toggleAttribute('data-selected', i === cursor))
    rows[cursor]?.scrollIntoView({ block: 'nearest' })
  }
  function render(append = false) {
    if (!anchor && !destination) {
      host.memory.query = input.value
      host.memory.group = group
    }
    const source = groups[group]!
    const matches = group === 0 && host.history
      ? entries.map(item => ({ item, title: [], subtitle: [] })) : matchItems(source.items(), input.value)
    const top = results.scrollTop
    results.replaceChildren()
    rows = matches.map(({ item, title, subtitle }, index) => {
      const row = el('div', item.child ? 'oa-find-childRow' : 'oa-find-row', el('span', 'oa-find-rowIcon', icon(item.glyph)),
        highlight(item.keys.title, title, 'oa-find-rowTitle'))
      if (item.keys.subtitle) row.append(highlight(item.keys.subtitle, subtitle, 'oa-find-rowSubtitle'))
      if (item.hint) row.append(el('span', 'oa-find-rowRight', item.hint))
      row.onpointermove = () => { if (cursor !== index) select(index) }
      row.onclick = () => item.choose(row)
      row.setAttribute('role', 'option')
      return row
    })
    failure.hidden = !failed || group !== 0
    if (!rows.length && failure.hidden && !(group === 0 && truncated)) {
      results.append(el('div', 'oa-find-notice', host.history && group === 0 && loading || '没有找到匹配项'))
    }
    results.append(...rows)
    if (group === 0 && truncated) results.append(el('div', 'oa-find-notice', '只显示了部分结果，请缩小搜索范围'))
    if (append) {
      results.scrollTop = top
      rows[cursor]?.toggleAttribute('data-selected', true)
    } else select(0)
  }
  function change(index: number) {
    group = (index + groups.length) % groups.length
    tabs.replaceChildren(...groups.map(({ label }, i) => {
      const tab = button(label, () => change(i), undefined, 'oa-find-tab')
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-selected', String(i === group))
      return tab
    }))
    tabs.append(el('span', 'oa-find-scope', host.board().canvas.name))
    input.focus()
    render()
  }
  input.oninput = refresh
  box.onkeydown = (event) => {
    if (event.isComposing || event.target === retry) return
    if (event.code === 'KeyF' && event.shiftKey && (event.metaKey || event.ctrlKey)) panels.close()
    else if (event.key === 'ArrowDown') select(cursor + 1)
    else if (event.key === 'ArrowUp') select(cursor - 1)
    else if (event.key === 'Enter') rows[cursor]?.click()
    else if (event.key === 'Tab' && !anchor) change(group + (event.shiftKey ? -1 : 1))
    else return
    event.preventDefault()
  }
  let generation = 0
  let next: string | null = null
  let reading = false
  function refresh() {
    generation++
    next = null
    entries.length = 0
    truncated = false
    reading = false
    failed = false
    loading = '正在读取对话…'
    render()
    void readPage()
  }
  function add(history: AgentHistory) {
    truncated ||= !!history.searchTruncated
    for (const { agent, project } of history.entries) {
      const subtitle = [agent.provider, agent.cwd, project?.checkout.currentBranch].filter(Boolean).join(' · ')
      const places = host.board().canvas.cards.flatMap(card => card.tabs.filter(tab =>
        tab.target?.agentId === agent.id && (!host.hostId || tab.hostId === host.hostId()))
        .map(tab => ({ card, tab })))
      const open = (separate = false) => { panels.close(); host.open(agent, destination, separate) }
      entries.push({
        keys: { title: agent.title || '新对话', subtitle, extra: [agent.id] }, glyph: host.glyph('oa:chat'),
        hint: places.length ? '已经开着' : undefined,
        choose(node) {
          if (!places.length || destination) return open()
          const rect = node.getBoundingClientRect()
          menu({ x: rect.right, y: rect.top, items: [
            ...places.map(({ card, tab }, i) => ({
              label: (card.name || host.title(tab)) + ' · 第 ' + (i + 1) + ' 处', icon: 'general/locate',
              run() { panels.close(); host.reveal(card.id, tab.id) },
            })),
            null, { label: '在新卡片中打开', icon: 'general/add', run: () => open(true) },
          ] })
        },
      })
    }
  }
  async function readPage() {
    if (!host.history || reading || signal.aborted) return
    const owner = generation
    const search = input.value.trim()
    const page = next ? { limit: 200, cursor: next } : { limit: 200 }
    reading = true
    retry.disabled = true
    try {
      const result = await host.history({ ...(search && { search }), sort: [{ key: 'updated_at', direction: 'desc' }], page })
      if (owner !== generation || signal.aborted) return
      failed = false
      next = result.pageInfo.hasMore ? result.pageInfo.nextCursor : null
      add(result)
      loading = entries.length ? '' : search ? '没有找到匹配项' : '还没有对话'
    } catch (error) {
      if (signal.aborted || owner !== generation) return
      failed = true
      message.textContent = error instanceof Error ? error.message : String(error)
    }
    reading = false
    retry.disabled = false
    if (group === 0) render(!!page.cursor)
  }
  results.onscroll = () => {
    if (group === 0 && next && !failed && Math.ceil(results.scrollTop + results.clientHeight) >= results.scrollHeight) void readPage()
  }
  change(first)
  input.select()
  void readPage()
}
