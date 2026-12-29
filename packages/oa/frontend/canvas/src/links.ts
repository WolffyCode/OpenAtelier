import { newTab, withTabs, type CardRecord, type LinkRule, type TabRecord } from '@openatelier/frontend-card'
import { element, icon, paletteVar, toast } from '@openatelier/frontend-ui-base'
import { addCard, cardAt, focus, patchCard, patchTab, tabAt } from './model.ts'
import { linkLineShape } from './layout/link-lines.ts'
import { placePopup } from './layout/popup-placement.ts'
import { svg } from './overlays.ts'
import type { Stage } from './actions.ts'
import type { CanvasRecord, LinkItem } from './types.ts'

/** A link is a rule on a source, not a new conversation identity. */
export function destination(canvas: CanvasRecord, rule?: LinkRule) {
  if (rule?.choice === 'existing') return cardAt(canvas,rule.cardId)
  if (rule?.choice === 'pin') return canvas.cards.find(card => card.linkGroups?.includes(rule.group))
}

function choiceLabel(rule: LinkRule) {
  if (rule.choice === 'pin') return '新增后固定'
  if (rule.choice === 'existing') return '目标卡已关闭'
  return '每次新增'
}

export function ruleFor(tab: TabRecord, item: LinkItem): LinkRule {
  const explicit = tab.links?.[item.id]
  if (explicit) return explicit
  if (item.rule === 'pin') return { choice:'pin', group: JSON.stringify([tab.id,item.id]) }
  return { choice:'new' }
}

export function bindings(stage: Stage) {
  const { current, views, commit } = stage
  const lines = svg('svg',{ class:'link-lines' })
  const over = svg('svg',{ class:'link-linesOverCards' })
  stage.element.prepend(lines)
  stage.element.append(over)
  const panelNode = element('div','link-panel')
  const hint = element('div','link-pickStrip')
  let asked: string | undefined
  let hovered: string | undefined
  let source: { tab: string; item: LinkItem } | undefined
  let intent: AbortController | undefined
  const items = (tab: TabRecord) => (stage.options.links?.(tab) ?? []).filter(item => item.id.startsWith('oa:'))
  const button = (id: string) => views.frames.get(id)?.head.querySelector<HTMLElement>('[data-oa-link-button]')
  const title = (tab: TabRecord) => views.labels.get(tab.id)?.title || '对话'
  const targetOf = (tab: TabRecord, item: LinkItem) => destination(current(),ruleFor(tab,item))
  function open(id: string, key: string, initial: Partial<TabRecord>, background = false) {
    const pair = tabAt(current(),id)
    if (!pair) return
    const item = items(pair.tab).find(entry => entry.id === key)
    if (!item) return
    const rule = ruleFor(pair.tab,item)
    const tab = newTab(initial)
    if (!item.accepts(tab)) return
    const card = destination(current(),rule)
    if (card) {
      const same = card.tabs.find(other => tab.target && other.target?.agentId === tab.target.agentId
        && other.target.instanceId === tab.target.instanceId && other.target.workspaceId === tab.target.workspaceId)
      const selected = same?.id ?? tab.id
      const next = same ? current() : patchCard(current(),card.id,withTabs(card,[tab],background ? card.selected : selected))
      commit(background ? next : focus(next,card.id,selected))
      if (!background) stage.reveal(card.id,selected)
      return
    }
    const group = rule?.choice === 'pin' ? rule.group : undefined
    const next = addCard(current(),stage.geo(),tab,pair.card,undefined,background,group)
    commit(next)
    if (!background && next.focus) stage.reveal(next.focus)
  }
  function change(id: string, item: LinkItem, rule?: LinkRule) {
    const pair = tabAt(current(),id)
    if (!pair) return
    const links = { ...pair.tab.links }
    if (rule) links[item.id] = rule
    else delete links[item.id]
    commit(patchTab(current(),id,{ links }))
  }
  function close() {
    const active = !!(asked || source)
    intent?.abort()
    panelNode.remove()
    hint.remove()
    if (asked) button(asked)?.setAttribute('aria-expanded','false')
    asked = undefined
    source = undefined
    render()
    return active
  }
  function pick(id?: string) {
    if (!source) return false
    if (!id) { close(); return true }
    const target = cardAt(current(),id)
    const tab = tabAt(current(),source.tab)
    if (!target || !tab || target.id === tab.card.id || !target.tabs.some(source.item.accepts)) {
      toast('请选择能打开这项内容的卡片')
      return true
    }
    change(source.tab,source.item,{ choice:'existing',cardId:id })
    close()
    return true
  }

  function panel(cardId: string, tabId?: string) {
    const card = cardAt(current(),cardId)
    const trigger = button(cardId)
    const was = asked
    close()
    if (!card || !trigger || was === cardId) return
    asked = cardId
    trigger.ariaExpanded = 'true'
    intent = new AbortController()
    const { signal } = intent
    const dismiss = element('button','link-headerButton',icon('general/close',12))
    dismiss.ariaLabel = '关闭'
    dismiss.onclick = () => close()
    const list = element('div','link-list')
    panelNode.role = 'dialog'
    panelNode.ariaLabel = '卡片联动'
    panelNode.dataset.oaLinkPanel = ''
    panelNode.replaceChildren(element('div','link-header',icon('link-chain'),element('b','','卡片联动'),
      element('span','link-spacer'),dismiss),list)
    const refresh = () => {
      close()
      panel(cardId,tabId)
    }
    for (const tab of card.tabs) {
      if (tabId && tab.id !== tabId) continue
      const rows = items(tab)
      const name = element('div','link-row link-tabRow',icon(views.labels.get(tab.id)!.glyph),title(tab))
      name.dataset.linking = String(rows.length > 0)
      list.append(name)
      for (const item of rows) {
        const target = targetOf(tab,item)
        const rule = ruleFor(tab,item)
        const label = element('button','link-row link-scene',icon(item.icon),item.label,element('span','link-summary',
          target ? title(target.tabs[0]!) : choiceLabel(rule)))
        const choices = element('div')
        label.onclick = () => { choices.hidden = !choices.hidden }
        for (const [key,text] of [['new','每次新增'],['pin','新增后固定'],['existing','选择已有']] as const) {
          const option = element('button','link-row link-option',element('span','link-radio'),text)
          option.role = 'radio'
          option.ariaChecked = String((rule?.choice ?? 'new') === key)
          option.onclick = () => {
            if (key === 'existing') {
              close()
              source = { tab:tab.id,item }
              hint.replaceChildren('选择一张卡片',element('span','','Esc 取消'))
              stage.element.append(hint)
              render()
              return
            }
            if (key === item.rule) change(tab.id,item)
            else if (key === 'pin') change(tab.id,item,{ choice:'pin',group:crypto.randomUUID() })
            else change(tab.id,item,{ choice:'new' })
            refresh()
          }
          choices.append(option)
        }
        if (target) {
          const locate = element('button','link-link','对准这张卡')
          locate.onclick = () => { close(); stage.reveal(target.id) }
          choices.append(locate)
        }
        list.append(label,choices)
      }
    }
    for (const origin of current().cards) for (const tab of origin.tabs) {
      for (const item of items(tab)) if (targetOf(tab,item)?.id === cardId) {
        const back = element('button','link-chip',title(tab),icon('general/locate',12))
        back.onclick = () => { close(); stage.reveal(origin.id,tab.id) }
        list.append(back)
      }
    }
    stage.element.append(panelNode)
    const rect = trigger.getBoundingClientRect()
    panelNode.style.cssText = 'width:392px'
    const layout = placePopup(rect,{ width:392,height:panelNode.scrollHeight },
      { width:window.innerWidth,height:window.innerHeight },{ prefer:'end',gap:9 })
    Object.assign(panelNode.style,{ top:layout.top+'px',left:layout.left+'px',maxHeight:layout.maxHeight+'px',width:layout.width+'px' })
    const beak = element('span','link-beak')
    beak.dataset.side = layout.vertical
    beak.style.left = layout.beakX + 'px'
    panelNode.prepend(beak)
    window.addEventListener('resize',close,{ signal })
    document.addEventListener('pointerdown',(event) => {
      if (!event.composedPath().includes(panelNode) && !event.composedPath().includes(trigger)) close()
    },{ signal,capture:true })
    window.addEventListener('keydown',(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close() }
    },{ signal,capture:true })
    render()
  }

  function render() {
    const canvas = current()
    const geo = stage.geo()
    const friends = new Map<string,Set<string>>()
    const record = (id: string, other: string) => {
      const known = friends.get(id) ?? new Set<string>()
      known.add(other)
      friends.set(id,known)
    }
    lines.replaceChildren()
    over.replaceChildren()
    const clip = svg('clipPath',{ id:'oa-link-covers-' + canvas.id })
    let slot = 0
    for (const card of canvas.cards) {
      const frame = views.frames.get(card.id)?.frame
      frame?.removeAttribute('data-oa-link-mark')
      if (source && frame) {
        const eligible = tabAt(canvas,source.tab)?.card.id !== card.id && card.tabs.some(source.item.accepts)
        frame.dataset.oaLinkMark = eligible ? 'pick-target' : 'pick-dim'
        frame.style.setProperty('--link-color',paletteVar(source.item.color))
      }
      const from = geo.screen(card)
      for (const tab of card.tabs) for (const item of items(tab)) {
        const target = targetOf(tab,item)
        if (!target || target.id === card.id) continue
        record(card.id,target.id)
        record(target.id,card.id)
        if (![card.id,target.id].some(id => asked === id || hovered === id)) continue
        if (target.maximized || card.maximized) continue
        const to = geo.screen(target)
        const shape = linkLineShape(from,to,slot++)
        const g = svg('g')
        g.style.setProperty('--link-color', paletteVar(item.color))
        g.append(svg('path',{ class:'link-linePath', d:shape.path }),
          svg('circle',{ class:'link-lineEnd',cx:shape.start.x,cy:shape.start.y,r:3 }),
          svg('polygon',{ class:'link-lineEnd',points:shape.arrow }))
        lines.append(g)
        const top = g.cloneNode(true) as SVGGElement
        top.setAttribute('clip-path','url(#'+clip.id+')')
        over.append(top)
      }
    }
    for (const card of canvas.cards) {
      const trigger = button(card.id)
      const count = friends.get(card.id)?.size ?? 0
      if (trigger) {
        trigger.classList.add('link-button')
        trigger.toggleAttribute('data-linked',!!count)
        trigger.ariaExpanded = String(asked === card.id)
        const badge = trigger.querySelector('.link-count')
        if (count && !badge) trigger.append(element('span','link-count',String(count)))
        else if (!count) badge?.remove()
        else if (badge) badge.textContent = String(count)
        trigger.onpointerenter = () => { hovered = card.id; render() }
        trigger.onpointerleave = () => { hovered = undefined; render() }
      }
      if (slot) {
        const { x,y,w,h } = geo.screen(card)
        clip.append(svg('rect',{ x,y,width:w,height:h }))
      }
    }
    if (slot) over.prepend(clip)
  }
  return { panel,pick,open,render,close }
}
