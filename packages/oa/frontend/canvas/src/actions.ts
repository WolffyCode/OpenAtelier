import { newTab, withTabs, withoutTab, type CardAction, type CardRecord, type TabRecord } from '@openatelier/frontend-card'
import { confirm, element, menu, toast, type MenuItem } from '@openatelier/frontend-ui-base'
import { addCard, cardAt, closeCard, detach, focus, patchCard, patchTab, pin, reopen, tabAt, type Geometry } from './model.ts'
import { worldPointAt } from './layout/world.ts'
import type { CanvasOptions, CanvasRecord } from './types.ts'
import type { Views } from './views.ts'

export interface Stage {
  element: HTMLElement
  views: Views
  options: CanvasOptions
  current(): CanvasRecord
  geo(): Geometry
  commit(canvas: CanvasRecord): void
  reveal(cardId: string, tabId?: string, aim?: boolean): void
  /** The user went to the tab now read. */
  enter(): void
}

export function cardActions(stage: Stage, links: (cardId: string, tabId?: string) => void,
  linked: (card: CardRecord, tabs: TabRecord[]) => boolean) {
  const { views, current, commit, reveal, enter } = stage
  let popup: (() => void) | undefined
  const undos = new Set<() => void>()
  function title(tab: TabRecord) { return views.labels.get(tab.id)?.title || tab.name || '新页签' }
  function cardName(card: CardRecord) {
    return card.name || title(card.tabs[0]!) + (card.tabs.length > 1 ? ' 等 ' + card.tabs.length + ' 个' : '')
  }
  function undo(id?: string, tabId?: string) {
    const next = reopen(current(), id)
    if (next !== current()) {
      commit(next)
      if (next.focus) reveal(next.focus, tabId)
    }
  }
  function restoreTab(cardId: string, tab: TabRecord, index: number) {
    const canvas = current()
    const archived = canvas.closed.find(item => item.tabs.some(entry => entry.id === tab.id))
    if (archived) return undo(archived.id, tab.id)
    const existing = tabAt(canvas, tab.id)
    if (existing) return reveal(existing.card.id, tab.id)
    const card = cardAt(canvas, cardId)
    if (!card) {
      const next = addCard(canvas, stage.geo(), tab)
      commit(next)
      if (next.focus) reveal(next.focus, tab.id)
      return
    }
    const restored = withTabs(card, [tab], tab.id, card.tabs[index]?.id)
    commit(patchCard(canvas, card.id, restored))
    reveal(card.id, tab.id)
  }
  function closed(name: string, owner: string, restore: () => void) {
    const duration = 6000
    const remove = toast('已关闭「' + name + '」', { label: '撤销', run() {
      if (current().id === owner) restore()
    } }, duration)
    undos.add(remove)
    // The undo callback retains the removed tab's state only for the lifetime of the toast.
    setTimeout(() => undos.delete(remove), duration)
  }
  function closeSelf(card: CardRecord, id: string) {
    const isRead = card.id === current().focus && card.selected === id
    const remaining = withoutTab(card, id)
    commit(remaining ? patchCard(current(), card.id, remaining) : closeCard(current(), card))
    if (isRead) enter()
  }
  async function close(card: CardRecord, tabId?: string, others = false) {
    const full = !others && (!tabId || card.tabs.length === 1)
    const closing = card.tabs.filter(tab => full || (others ? tab.id !== tabId : tab.id === tabId))
    if (!closing.length) return
    const warnings = closing.flatMap(tab => stage.options.unfinished(tab))
    const name = full ? cardName(card) : title(closing[0]!)
    if (linked(card,closing)) warnings.push('关闭以后，这几条联动将断开，其他卡片保留。')
    const owner = current().id
    const tabIds = card.tabs.map(tab => tab.id).join('/')
    if (warnings.length) {
      const approved = await confirm({
        title: others ? '关闭其他页签？' : '关闭「' + name + '」' + (full ? '这张卡？' : '这个页签？'),
        body: warnings.join('\n'), accept: '关闭',
      })
      if (!approved) return
    }
    const latest = cardAt(current(), card.id)
    if (current().id !== owner || !latest || latest.tabs.map(tab => tab.id).join('/') !== tabIds) return
    if (full) {
      const isRead = latest.id === current().focus
      commit(closeCard(current(),latest))
      if (isRead) enter()
      if (!cardAt(current(), latest.id)) closed(name, owner, () => undo(latest.id))
    } else if (others && tabId) {
      commit(patchCard(current(),latest.id, { tabs: latest.tabs.filter(tab => tab.id === tabId), selected: tabId, collapsed: false }))
      enter()
    } else if (tabId) {
      const index = latest.tabs.findIndex(tab => tab.id === tabId)
      const tab = latest.tabs[index]!
      closeSelf(latest, tabId)
      if (!tabAt(current(), tabId)) closed(name, owner, () => restoreTab(latest.id, tab, index))
    }
  }

  function action(id: string, name: CardAction, tabId?: string) {
    const canvas = current()
    const card = cardAt(canvas,id)
    if (!card) return
    switch (name) {
      case 'browse': commit(focus(canvas,id,tabId)); break
      case 'select': commit(focus(canvas,id,tabId)); enter(); break
      case 'closeCard': void close(card); break
      case 'closeTab': void close(card,tabId ?? card.selected); break
      case 'pin': if (!card.maximized) commit(pin(canvas,stage.geo(),card)); break
      case 'maximize': commit(patchCard(focus(canvas,id),id,{ maximized: !card.maximized })); break
      case 'newTab': {
        const tab = newTab()
        commit(focus(patchCard(canvas,id,{ ...withTabs(card,[tab],tab.id), collapsed: false }),id))
        break
      }
      case 'collapse': commit(patchCard(canvas,id,{ collapsed: !card.collapsed })); break
      case 'link': links(id,tabId); break
    }
  }

  function rename(card: CardRecord, tab?: TabRecord) {
    const view = views.frames.get(card.id)
    if (!view) return
    const input = element('input', tab ? 'tabNameField' : 'cardNameInput')
    const currentName = tab ? title(tab) : cardName(card)
    input.value = currentName
    input.maxLength = 128
    input.ariaLabel = tab ? '重命名页签' : '重命名卡片'
    const field = element('div','cardNameField', input)
    view.head.prepend(field)
    const hidden = [...view.head.querySelectorAll<HTMLElement>('.tabs,.titleTab')]
    hidden.forEach((node) => { node.hidden = true })
    let cancelled = false
    input.onblur = () => {
      field.remove()
      hidden.forEach((node) => { node.hidden = false })
      const name = input.value.trim() || undefined
      if (cancelled || name === currentName || !cardAt(current(),card.id)) return
      commit(tab ? patchTab(current(),tab.id,{ name }) : patchCard(current(),card.id,{ name }))
    }
    input.onkeydown = (event) => {
      event.stopPropagation()
      if (event.isComposing || !['Enter','Escape'].includes(event.key)) return
      event.preventDefault()
      cancelled = event.key === 'Escape'
      input.blur()
    }
    input.focus({ preventScroll: true })
    input.select()
  }

  function entries(card: CardRecord, tab?: TabRecord) {
    const items: (MenuItem | null)[] = []
    const run = (name: CardAction) => () => action(card.id,name)
    if (tab) {
      const multi = card.tabs.length > 1
      const kind = stage.options.tiles?.find(tile => tile.kind === tab.kind)?.label ?? '新页签'
      items.push({ label:'页签特有', heading:true, icon:views.labels.get(tab.id)?.glyph,
        tip:'只管这一个页签：'+kind+'「'+title(tab)+'」' })
      if (stage.options.links?.(tab).length || linked(card,[tab])) {
        items.push({ label:'联动设置…', icon:'link-chain', run:() => links(card.id,tab.id) },null)
      }
      const contributed = stage.options.menu?.(card, tab)
      if (contributed?.length) items.push(...contributed, null)
      const only = multi ? undefined : '只有一个页签'
      items.push({ label: multi ? '重命名页签…' : '重命名…', icon:'general/edit', run: () => rename(card,tab) },
        { label: '复制页签', icon:'general/copy', run: () => {
          const live = cardAt(current(),card.id)
          const source = live?.tabs.find(t => t.id === tab.id)
          if (!live || !source) return
          const copy = newTab({ ...structuredClone(source), pendingMessageId: undefined })
          const before = live.tabs[live.tabs.indexOf(source) + 1]?.id
          commit(patchCard(current(),card.id,{ ...withTabs(live,[copy],copy.id,before), collapsed: false }))
        } },
        { label:'拆成新卡', icon:'general/splitVertically', disabled:!multi || !!card.pinned,
          note:only ?? (card.pinned ? '已固定' : undefined),run:() => commit(detach(current(),stage.geo(),tab.id)) },
        null,
        { label:'关闭页签', icon:'general/close', run:() => action(card.id,'closeTab',tab.id) },
        { label:'关闭其他页签', icon:'general/close', note:only,disabled:!multi,run:() => void close(card,tab.id,true) },null)
    }
    items.push({ label:'卡片公共',heading:true,icon:'oi/general/layers',tip:'跟着整张卡走，每个页签都一样' })
    items.push(...stage.options.menu?.(card) ?? [])
    if (!card.maximized) items.push({
      label:card.pinned ? '取消固定' : '固定卡片',icon:card.pinned ? 'pin-filled' : 'general/pin',run:run('pin'),
    })
    const badge = views.frames.get(card.id)?.head.querySelector('.link-count')?.textContent
    const reason = card.maximized ? '放大着' : card.pinned ? '已固定' : undefined
    items.push({ label:'卡片联动…', icon:'link-chain', note:badge ? '已联动 '+badge : undefined,run:run('link') },
      { label:'新增页签', icon:'general/add', run:run('newTab') },
      { label:card.maximized ? '还原' : '放大',icon:card.maximized ? 'restore-arrows' : 'max-arrows', run:run('maximize') },
      { label:'对准这张卡',icon:'general/locate',disabled:!!reason,note:reason,
        run:() => reveal(card.id,undefined,true) })
    if (card.tabs.length > 1) items.push(null,{ label:card.collapsed ? '展开页签条' : '收起页签条', icon:card.collapsed ? 'general/expandAll' : 'general/collapseAll', run:run('collapse') },
      { label:'重命名卡片…', icon:'general/edit',run:() => rename(card) })
    if (!card.maximized) items.push(null, { label:'关闭卡片', icon:'general/close', run:run('closeCard') })
    return items
  }

  function context(event: MouseEvent) {
    if (!(event.target instanceof Element)) return
    const target = event.target
    const cardId = target.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
    const card = cardId ? cardAt(current(),cardId) : undefined
    if (card && target.closest('.body') && !target.closest('.gridArea')) return
    event.preventDefault()
    if (card) commit(focus(current(),card.id))
    const tabId = target.closest<HTMLElement>('[data-tab]')?.dataset.tab
    const page = stage.element.getBoundingClientRect()
    const point = worldPointAt(stage.geo().camera,{ x: event.clientX-page.left, y: event.clientY-page.top })
    const items = card ? entries(card,card.tabs.find(tab => tab.id === tabId)) : [
      { label: '新增卡片', icon: 'general/add',
        run: () => commit(addCard(current(),stage.geo(),newTab(),undefined,point)) },
      ...stage.options.extraMenu?.() ?? [],
    ]
    popup?.()
    popup = menu({ x: event.clientX, y: event.clientY, items, minWidth: tabId ? 264 : undefined })
  }

  return { action, context, undo, closeSelf, dispose() { popup?.(); undos.forEach(remove => remove()); undos.clear() } }
}
