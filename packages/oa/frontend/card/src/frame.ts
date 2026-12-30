import { choiceButton, element, icon, menu, paletteVar, type ChoiceList } from '@openatelier/frontend-ui-base'
import { flowLightOf, FLOW_COLOR_PROPERTY } from './flow-light.ts'
import { ICON_TAB_WIDTH, SELECTED_TAB_LEAST_WIDTH, stripFades, stripLayout, revealedScrollLeft, unseenTabCount } from './tab-strip.ts'
import { DRAG_MS, isMotionReduced, openTab, slideTabs, tabPlacesIn } from './drag-motion.ts'
import { mostUrgent, statuses, statusWord, type CardRecord } from './records.ts'

/** Browsing selects a tab like `select`, but the keyboard stays on the tab titles. */
export type CardAction = 'select' | 'browse' | 'closeTab' | 'closeCard' | 'pin' | 'maximize' | 'newTab' | 'link' | 'collapse'
export interface TabLabel { title: string; status: string; copies: number; glyph: string; color: string }
export interface FrameInput {
  card: CardRecord
  labels: Map<string, TabLabel>
  focused: boolean
  zoom: number
  tier: 'normal' | 'view' | 'summary' | 'block'
  color: string
}

function control(label: string, glyph: string, run: () => void, cls = 'headButton', size = 16) {
  const button = element('button', cls, icon(glyph, size))
  button.type = 'button'
  button.dataset.control = ''
  button.ariaLabel = label
  button.title = label
  button.onclick = (event) => { event.stopPropagation(); run() }
  return button
}

function statusMark(status: string, selected: boolean) {
  const { kind, light } = statuses.get(status) ?? statuses.get('失败')!
  const word = statusWord(status)
  const isChip = selected && !!word
  const mark = element('span', isChip ? 'statusChip' : 'tabMark')
  if (isChip) mark.dataset.oaStatusChip = kind
  else mark.dataset.oaTabMark = kind
  mark.dataset.light = light
  if (word) mark.title = word
  else {
    mark.role = 'img'
    mark.ariaLabel = status
  }
  if (light !== 'quiet') mark.append(element('span', light === 'flow' ? 'statusRing' : 'statusDot'))
  if (isChip) mark.append(element('span', 'statusWord', word))
  return mark
}

/** Rebuild chrome only when a label or a control changes. Never detach a live editor to update the header. */
export function createFrame(id: string, run: (name: CardAction, tab?: string) => void, pictures: Map<string, HTMLCanvasElement>) {
  const head = element('div', 'head metrics cardHead')
  head.dataset.oaCardHead = ''
  head.tabIndex = -1
  head.style.cssText = '--kept-actions:4;--tab-glyph-size:16px;--tab-close-size:14px'
  const body = element('div', 'body')
  const slot = element('div', 'contentSlot', body)
  const frame = element('article', 'card', head, slot)
  frame.dataset.oaCard = id
  const cover = element('div', 'viewCover')
  cover.dataset.oaViewCover = ''
  const summary = element('div')
  const flow = element('div', 'statusFlow')
  const handles = ['n','s','e','w','ne','sw','nw','se'].map((edge) => {
    const node = element('div', 'resize')
    node.dataset.edge = edge
    return node
  })
  frame.append(...handles)
  let lastChrome = ''
  let lastFlow = ''
  let lastSummary = ''
  let align: (() => void) | undefined
  let popup: (() => void) | undefined
  let lightFrame = 0
  const observer = new ResizeObserver(() => align?.())
  observer.observe(head)
  function paintLight() {
    if (lightFrame) cancelAnimationFrame(lightFrame)
    lightFrame = requestAnimationFrame(() => {
      lightFrame = 0
      if (!flow.isConnected) return
      const src = flowLightOf(flow, pictures)
      if (!src) return
      flow.replaceChildren(...['top','right','bottom','left'].map((part) => {
        const image = element('canvas', 'flowLight')
        image.width = src.width
        image.height = src.height
        image.getContext('2d')?.drawImage(src,0,0)
        image.ariaHidden = 'true'
        const side = element('span', 'flowPart', image)
        side.dataset.part = part
        return side
      }))
    })
  }
  flow.ontransitionend = (event) => { if (event.propertyName === FLOW_COLOR_PROPERTY) paintLight() }

  function drawHeader(card: CardRecord, labels: Map<string, TabLabel>) {
    const multi = card.tabs.length > 1
    const strip = element('div', 'tabs')
    const previous = head.querySelector<HTMLElement>('.tabs')
    const places = previous ? tabPlacesIn(previous) : undefined
    const scroll = previous?.scrollLeft ?? 0
    const more = control('全部页签', 'general/chevronDown', () => {
      const point = more.getBoundingClientRect()
      popup?.()
      popup = menu({ x: point.left, y: point.bottom + 4, items: [
        { heading:true, label:'这张卡的 '+card.tabs.length+' 个页签' },
        ...card.tabs.map(tab => ({
          label: labels.get(tab.id)!.title, checked: tab.id === card.selected, icon:labels.get(tab.id)!.glyph,
          note: statusWord(labels.get(tab.id)!.status), run: () => run('select', tab.id),
        })),
        null, {
          label: card.collapsed ? '展开页签条' : '收起页签条',
          icon: card.collapsed ? 'general/expandAll' : 'general/collapseAll', run: () => run('collapse'),
        },
      ] })
    }, 'tabsMore', 12)
    const count = element('span')
    more.append(count)
    strip.role = 'tablist'
    strip.style.cssText = '--icon-tab-width:' + ICON_TAB_WIDTH + 'px;--selected-tab-least:' + SELECTED_TAB_LEAST_WIDTH + 'px'
    head.replaceChildren()
    head.toggleAttribute('data-title-line', !multi)
    let selectedTab: HTMLElement | undefined
    const nodes: HTMLElement[] = []
    for (const tab of card.tabs) {
      const selected = tab.id === card.selected
      if (card.collapsed && !selected) continue
      const label = labels.get(tab.id)!
      const glyph = element('span', 'icon', icon(label.glyph))
      glyph.style.color = paletteVar(label.color)
      const button = element('div', (multi ? 'tab' : 'titleTab') + ' cardTab' + (selected ? ' shownCardTab' : ''),
        glyph, element('span', 'title', label.title))
      button.dataset.tab = tab.id
      button.title = label.title
      button.ariaLabel = label.title
      button.tabIndex = selected ? 0 : -1
      if (multi) {
        button.role = 'tab'
        button.ariaSelected = String(selected)
      } else button.dataset.oaTitleTab = ''
      if (selected) selectedTab = button
      if (label.copies > 1 && selected) {
        const badge = element('span','syncBadge',icon('sync-cards',11),String(label.copies))
        badge.dataset.oaSyncBadge = String(label.copies)
        button.append(badge)
      }
      if (label.status) button.append(statusMark(label.status, selected && !multi))
      if (multi || !card.maximized) {
        const close = control('关闭页签', 'general/close', () => run('closeTab', tab.id), 'tabClose', 14)
        close.dataset.oaTabClose = ''
        button.append(close)
      }
      button.onclick = () => run('select', tab.id)
      button.onkeydown = (event) => {
        const keys = ['ArrowLeft','ArrowRight','Home','End','Enter',' ']
        // With a modifier the key belongs to a window command.
        const isModified = event.metaKey || event.shiftKey || event.ctrlKey || event.altKey
        if (isModified || !keys.includes(event.key)) return
        event.preventDefault()
        const list = card.tabs
        let index = list.indexOf(tab)
        if (event.key === 'ArrowRight') index++
        if (event.key === 'ArrowLeft') index--
        if (event.key === 'Home') index = 0
        if (event.key === 'End') index = list.length - 1
        run('browse', list[(index + list.length) % list.length]!.id)
        head.querySelector<HTMLElement>('[aria-selected=true]')?.focus({ preventScroll: true })
      }
      nodes.push(button)
      if (multi) strip.append(button)
      else head.append(button)
    }
    const add = control('新增页签', 'general/add', () => run('newTab'))
    add.dataset.oaAddTab = ''
    if (multi) head.append(strip, more)
    if (!card.maximized) head.append(add)
    const blank = element('span', 'grow')
    blank.dataset.oaHeadBlank = ''
    const actions = element('div', 'headActions')
    actions.dataset.oaHeadActions = ''
    if (!card.maximized) {
      const pin = control(card.pinned ? '取消固定' : '固定', card.pinned ? 'pin-filled' : 'general/pin', () => run('pin'))
      pin.ariaPressed = String(!!card.pinned)
      actions.append(pin)
    }
    const link = control('卡片联动', 'link-chain', () => run('link'))
    link.dataset.oaLinkButton = ''
    actions.append(link)
    if (card.maximized) actions.append(add)
    actions.append(control(card.maximized ? '还原' : '放大', card.maximized ? 'restore-arrows' : 'max-arrows', () => run('maximize')))
    if (!card.maximized) {
      const close = control('关闭卡片', 'general/close', () => run('closeCard'))
      close.dataset.oaCardClose = ''
      actions.append(close)
    }
    head.append(blank, actions)
    align = undefined
    if (!multi || !selectedTab) return
    const current = selectedTab
    strip.scrollLeft = scroll
    function fades() {
      const { left, right } = stripFades({ left: strip.scrollLeft, width: strip.clientWidth, contentWidth: strip.scrollWidth })
      strip.dataset.fade = left && right ? 'both' : left ? 'left' : right ? 'right' : ''
      const hidden = card.tabs.length - nodes.length + unseenTabCount(strip.getBoundingClientRect(), { left, right },
        strip.getBoundingClientRect().width / (strip.offsetWidth || 1), nodes.map(node => node.getBoundingClientRect()))
      more.dataset.oaTabsMore = String(hidden)
      count.textContent = String(hidden || card.tabs.length)
    }
    align = () => {
      if (!head.isConnected) return
      const room = head.clientWidth - actions.offsetWidth - add.offsetWidth - 48
      const layout = stripLayout(room, nodes.length, strip.hasAttribute('data-compact'), 150)
      strip.toggleAttribute('data-compact', layout.compact)
      strip.toggleAttribute('data-crowded-out', room < SELECTED_TAB_LEAST_WIDTH)
      nodes.forEach(node => node.toggleAttribute('data-icon-only', layout.compact && node !== current))
      more.hidden = !card.collapsed && !layout.overflow && room >= SELECTED_TAB_LEAST_WIDTH
      strip.scrollLeft = revealedScrollLeft({
        scrollLeft: strip.scrollLeft, width: strip.clientWidth,
        tabLeft: current.offsetLeft - strip.offsetLeft, tabWidth: current.offsetWidth })
      fades()
    }
    strip.onscroll = fades
    strip.onwheel = (event) => {
      if (event.ctrlKey || event.metaKey || strip.scrollWidth <= strip.clientWidth) return
      event.preventDefault()
      strip.scrollLeft += event.deltaY || event.deltaX
    }
    align()
    if (places && !isMotionReduced(window)) {
      slideTabs(strip, places, { duration: DRAG_MS.collapse, delay: 0 })
      nodes.forEach((node) => { if (!places.has(node.dataset.tab!)) openTab(node, 0) })
    }
  }

  function update({ card, focused, labels, tier, zoom, color }: FrameInput) {
    const chosen = labels.get(card.selected)!
    const face = tier === 'summary' || tier === 'block'
    const tabLabels = card.tabs.map(tab => labels.get(tab.id)!)
    const status = mostUrgent(tabLabels)?.status || ''
    // A status that is only a dot leaves the card's own outline to the other tabs.
    const outline = statuses.get(mostUrgent(tabLabels.filter(label => statusWord(label.status)))?.status ?? '')
    frame.toggleAttribute('data-focused', focused)
    frame.toggleAttribute('data-pinned', !!card.pinned)
    frame.toggleAttribute('data-maximized', !!card.maximized)
    frame.dataset.oaFace = tier
    if (outline && !outline.tabOnly) {
      frame.dataset.oaStatus = outline.kind
      frame.dataset.oaStatusLight = outline.light
    } else {
      delete frame.dataset.oaStatus
      delete frame.dataset.oaStatusLight
    }
    const chrome = JSON.stringify([card.selected, !!card.collapsed, !!card.maximized, !!card.pinned,
      card.tabs.map(tab => [tab.id, labels.get(tab.id)])])
    if (chrome !== lastChrome) {
      lastChrome = chrome
      drawHeader(card, labels)
    }
    const line = outline?.line ?? (focused ? 'focused' : '')
    const paint = [line, color, face, !!card.maximized].join('/')
    if (paint !== lastFlow) {
      lastFlow = paint
      if (!line || card.maximized || face) flow.remove()
      else {
        flow.dataset.oaStatusFlow = line
        frame.append(flow)
        paintLight()
      }
    }
    slot.inert = tier !== 'normal'
    body.hidden = face
    handles.forEach((handle) => { handle.hidden = !!card.maximized || face })
    if (tier === 'view') {
      if (!cover.isConnected) frame.append(cover)
    } else cover.remove()
    if (!face) { summary.remove(); lastSummary = ''; return }
    summary.style.setProperty('--oa-face-zoom', String(zoom))
    summary.style.setProperty('--oa-face-kind', paletteVar(chosen.color))
    summary.toggleAttribute('data-focused', focused)
    const key = [tier, chrome, card.name].join('/')
    if (lastSummary !== key) {
      lastSummary = key
      summary.className = 'summary-' + (tier === 'block' ? 'block' : 'face')
      summary.replaceChildren()
      if (tier === 'summary') {
        summary.append(element('div','summary-title',icon(chosen.glyph),element('span','summary-name',card.name || chosen.title)))
        for (const tab of card.tabs.slice(0, 3)) summary.append(element('div','summary-line',labels.get(tab.id)!.title))
      }
      if (status) summary.append(element('span', 'summary-corner', statusMark(status, false)))
      frame.append(summary)
    }
  }
  return { frame, head, body, update, dispose() {
    if (lightFrame) cancelAnimationFrame(lightFrame)
    observer.disconnect()
    popup?.()
    frame.remove()
  } }
}

/** Render the grid as a view, replacing its contents in place when a component is chosen. */
export function gridBody(tiles: { label: string; glyph: string; color: string; choices?: ChoiceList; run(value?: string): void }[]) {
  const pickers: ReturnType<typeof choiceButton>[] = []
  const row = element('div', 'gridTiles')
  row.style.setProperty('--oa-grid-count', String(tiles.length))
  row.style.setProperty('--oa-grid-compact-columns', String(Math.min(3,tiles.length)))
  const grid = element('div', 'grid', row)
  for (const tile of tiles) {
    const glyph = element('div', 'gridGlyph tile', icon(tile.glyph, 24))
    glyph.style.setProperty('--oa-plugin-color', paletteVar(tile.color))
    const button = element('button', 'gridTile', glyph, element('span', 'gridName', tile.label))
    button.type = 'button'
    button.onclick = () => tile.run()
    if (tile.choices) {
      const more = element('button', 'gridChoices', icon('general/chevronDown', 12))
      more.type = 'button'
      pickers.push(choiceButton(more, tile.choices, tile.run))
      row.append(element('div', 'gridWithChoices', button, more))
    } else row.append(button)
  }
  grid.onkeydown = (event) => {
    if (!event.key.startsWith('Arrow')) return
    row.dataset.keyboard = ''
    const controls = [...row.querySelectorAll<HTMLButtonElement>('button:not([hidden])')]
    const jump = Math.max(1, Math.floor(row.clientWidth / 98))
    const index = controls.findIndex(button => button === event.target)
    const delta = ({ ArrowLeft:-1, ArrowRight:1, ArrowUp:-jump, ArrowDown:jump })[event.key] ?? 0
    event.preventDefault()
    controls[index + delta]?.focus()
  }
  grid.onpointermove = () => delete row.dataset.keyboard
  const hide = () => { for (const picker of pickers) picker.hide() }
  return {
    element: element('div', 'gridArea', grid),
    onShow() { for (const picker of pickers) picker.show() },
    onHide: hide, dispose: hide,
  }
}
