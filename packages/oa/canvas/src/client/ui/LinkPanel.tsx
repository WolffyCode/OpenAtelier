/**
 * The linkage panel (S9 一, 卡片实现规格 20): for each tab of a card, how each kind of content it opens goes into a
 * card. It only reads the link model and sends it commands; which panel is open is the model's too, so the panel can
 * come and go with its card's UI.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import { linkLineShape } from '../../layout/link-lines.ts'
import { placePopup, type PopupAnchor, type PopupPlacement } from '../../layout/popup-placement.ts'
import type { CardId, ComponentId } from '../../types.ts'
import type { LinkEdge, LinkFeature, OpenLinkPanel } from '../link-model.ts'
import type { CardContext } from './CardContent.tsx'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/** S9: the panel is 392 wide, narrower only in a narrow window. */
const PANEL_WIDTH = 392
/** 卡片实现规格 18: the panel is 9 from its anchor; a card's grows leftwards from its button, a tab's rightwards. */
const PANEL_GAP = 9
/** The list keeps at least this much room when the window is short (卡片实现规格 18). */
const LIST_MIN_HEIGHT = 80
/** A source chip names its tab in at most this many characters (卡片实现规格 20). */
const CHIP_NAME_LENGTH = 10
/** A card panel opened from a menu, before the head has a button, grows from the head's right end. */
const HEAD_END_WIDTH = 24
const ELLIPSIS = '…'

function colorStyle(item: LinkFeature['item']): CSSProperties {
  return { '--link-color': paletteVar(item.color) } as CSSProperties
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function shortened(name: string): string {
  const characters = Array.from(graphemes.segment(name), part => part.segment)
  return characters.length <= CHIP_NAME_LENGTH ? name : characters.slice(0, CHIP_NAME_LENGTH).join('') + ELLIPSIS
}

/** Only laid-out elements can anchor the panel. */
function shownIn(card: Element, selector: string): Element | null {
  const element = card.querySelector(selector)
  if (element === null) return null
  const box = element.getBoundingClientRect()
  return box.width > 0 && box.height > 0 ? element : null
}

/** Anchor to the requested tab, then the link button, falling back to the card head. */
function anchorOf(panel: OpenLinkPanel, document: Document): PopupAnchor | undefined {
  const card = document.querySelector(`[data-oa-card="${CSS.escape(panel.cardId)}"]`)
  if (card === null) return undefined
  const tab = panel.componentId === undefined ? null : shownIn(card, `[data-tab="${CSS.escape(panel.componentId)}"]`)
  const button = shownIn(card, '[data-oa-link-button]')
  const head = card.querySelector('[data-oa-card-head]')
  const element = tab ?? button ?? head
  if (element === null) return undefined
  const box = element.getBoundingClientRect()
  const isHeadEnd = element === head && panel.componentId === undefined
  const left = isHeadEnd ? box.right - HEAD_END_WIDTH : box.left
  return { left, top: box.top, right: box.right, bottom: box.bottom }
}

/** The names the panel shows, read from the canvas view. */
interface Names {
  tab(componentId: ComponentId): string
  card(cardId: CardId): string
  /** The card a scene opens into: for listed content by the tab it shows now, as the list itself names it. */
  target(feature: LinkFeature): string | undefined
  kind(componentId: ComponentId): string
}

function namesOf(context: CardContext): Names {
  const { stage } = context
  return {
    tab: componentId => stage.tabNameOf(componentId),
    // 卡片实现规格 8.1: the card's name, as the search panel and the card head say it.
    card: cardId => stage.model.cardNameOf(cardId)?.name ?? '',
    target: ({ item, targetCardId }) => {
      if (targetCardId === undefined) return undefined
      if (item.listing === undefined) return stage.model.cardNameOf(targetCardId)?.name ?? ''
      const count = stage.tabsOf(targetCardId).length
      const name = stage.model.shownNameOf(targetCardId)
      return count > 1 ? context.t('card.nameMany', { name, count }) : name
    },
    kind: (componentId) => {
      const record = stage.model.component(componentId)
      return record === undefined ? '' : stage.registry.effective(record.kind)?.label() ?? record.kind
    },
  }
}

/** What a scene's row says it does now (S9 每一类平时只占一行). */
function summaryOf(feature: LinkFeature, features: readonly LinkFeature[], names: Names, context: CardContext): string {
  const { t } = context
  if (!feature.hasReceiver) return t('link.state.noReceiver')
  const target = names.target(feature)
  if (feature.choice === 'new') return t('link.state.new')
  if (feature.choice === 'existing') return t('link.state.existing', { name: target ?? '' })
  const sameTabMembers = features.filter(other => other.componentId === feature.componentId && other.group === feature.group)
  const leader = sameTabMembers[0] ?? feature
  if (leader.scene !== feature.scene) return t('link.state.with', { name: leader.item.label() })
  const isAlone = feature.mates.length === 0
  if (isAlone) return target === undefined ? t('link.state.aloneNone') : t('link.state.alone', { name: target })
  return target === undefined ? t('link.state.pinnedNone') : t('link.state.pinned', { name: target })
}

function ClassIcon({ feature }: { readonly feature: LinkFeature }) {
  return <Icon name={feature.item.icon} size={14} />
}

/** The tab's kind glyph in its kind colour, as its label shows it. */
function KindIcon({ componentId, context, size }: {
  readonly componentId: ComponentId
  readonly context: CardContext
  readonly size: number
}) {
  const record = context.stage.model.component(componentId)
  const type = record === undefined ? undefined : context.stage.registry.effective(record.kind)
  if (type === undefined) return <Icon name='status/warning' size={size} />
  return <span style={{ color: paletteVar(type.color), display: 'inline-flex' }}><Icon name={type.glyph} size={size} /></span>
}

/** 「跟谁一起」: the tab's own scenes ticked into this group or not, and the other tabs' folded in a line (S9). */
function Together({ feature, features, names, context }: {
  readonly feature: LinkFeature
  readonly features: readonly LinkFeature[]
  readonly names: Names
  readonly context: CardContext
}) {
  const { stage, t } = context
  const links = stage.model.links
  const [isOthersOpen, setOthersOpen] = useState(false)
  const own = features.filter(other => other.componentId === feature.componentId && other.scene !== feature.scene)
  // Listed content keeps a card of its own: each list opens by its own rule.
  const others = features.filter(other => other.componentId !== feature.componentId && other.item.listing === undefined)
  const target = names.target(feature)
  const mate = (other: LinkFeature, label: string): ReactNode => {
    const isTogether = other.group === feature.group
    return <button
      key={other.componentId + other.scene}
      type='button'
      role='checkbox'
      className={css.mate}
      aria-checked={isTogether}
      data-oa-link-mate={other.scene}
      style={colorStyle(other.item)}
      onClick={() => { links.setTogether(feature, other, !isTogether).catch(reportFailure) }}
    >
      <span className={css.checkbox} />
      <i className={css.dot} />
      <span className={css.name}>{label}</span>
      {!isTogether && <span className={css.now}>{summaryOf(other, features, names, context)}</span>}
    </button>
  }
  return <div className={css.mates} data-oa-link-together=''>
    <div className={css.matesTitle}>{target === undefined ? t('link.togetherNone') : t('link.together', { name: target })}</div>
    {own.map(other => mate(other, other.item.label()))}
    {others.length > 0 && <button
      type='button'
      className={css.mate}
      data-more=''
      aria-expanded={isOthersOpen}
      onClick={() => { setOthersOpen(!isOthersOpen) }}
    >
      <Icon name={isOthersOpen ? 'general/chevronDown' : 'general/chevronRight'} size={12} />
      {t('link.otherCards', { count: others.length })}
    </button>}
    {isOthersOpen && others.map(other => mate(other, t('link.mateOther', { tab: names.tab(other.componentId), name: other.item.label() })))}
  </div>
}

/** One scene opened up: the three choices, what the chosen one does now, and the 「跟谁一起」 list under 「新增后固定」. */
function Choices({ feature, features, names, context }: {
  readonly feature: LinkFeature
  readonly features: readonly LinkFeature[]
  readonly names: Names
  readonly context: CardContext
}) {
  const { stage, t } = context
  const links = stage.model.links
  const isDisabled = !feature.hasReceiver
  const targetCardId = feature.targetCardId
  const target = names.target(feature)
  const isPickable = links.hasPickable(feature.item)
  // The panel can close with the pointer still on a choice.
  useEffect(() => () => { links.pointChoice(feature, undefined) }, [links])
  const choices = [
    { choice: 'new', label: t('link.choice.new'), run: () => links.choose(feature, 'new') },
    { choice: 'pin', label: t('link.choice.pin'), run: () => links.choose(feature, 'pin') },
    { choice: 'existing', label: t('link.choice.existing'), run: () => { links.startPicking(feature) } },
  ] as const
  return <div data-oa-link-choices={feature.scene}>
    {isDisabled && <div className={css.warn} data-oa-link-warn='no-receiver' title={t('link.noReceiverTip', { name: feature.item.label() })}>
      <Icon name='status/warning' size={12} />{t('link.state.noReceiver')}
    </div>}
    {feature.closedPick !== undefined && <div className={css.warn} data-oa-link-warn='closed-pick'>
      {t('link.closedPick')}
      <button type='button' className={css.link} onClick={() => { links.acknowledgeClosedPick(feature).catch(reportFailure) }}>
        {t('link.acknowledge')}
      </button>
    </div>}
    {choices.map((item) => {
      const isChosen = feature.choice === item.choice
      // A kind of content nothing shows has only its greyed choices (S9 没有能显示这一类的卡片).
      const isDetailed = isChosen && !isDisabled
      const isUnpickable = item.choice === 'existing' && !isPickable
      const isOff = isDisabled || isUnpickable
      return <div key={item.choice}>
        <button
          type='button'
          role='radio'
          className={`${css.row} ${css.option}`}
          aria-checked={isChosen}
          aria-disabled={isOff}
          title={isUnpickable ? t('link.noCardToPick') : undefined}
          data-oa-link-choice={item.choice}
          onPointerEnter={() => { if (!isOff) links.pointChoice(feature, item.choice) }}
          onPointerLeave={() => { links.pointChoice(feature, undefined) }}
          onClick={() => {
            if (isOff) return
            Promise.resolve(item.run()).catch(reportFailure)
          }}
        >
          <span className={css.radio} />
          {item.label}
          {feature.factory === item.choice && <Tooltip label={t('link.factory')} portal>
            <span className={css.factory} data-oa-link-factory='' />
          </Tooltip>}
        </button>
        {isDetailed && item.choice === 'pin' && <div className={css.state}>
          {target === undefined ? t('link.status.notYet') : <strong>{t('link.status.target', { name: target })}</strong>}
        </div>}
        {isDetailed && item.choice === 'existing' && targetCardId !== undefined && <div className={css.state}>
          <strong>{t('link.status.target', { name: target ?? '' })}</strong>
          <button
            type='button'
            className={css.link}
            title={t('link.reveal')}
            aria-label={t('link.reveal')}
            onClick={() => { stage.aimAtCard(targetCardId) }}
          ><Icon name='general/locate' size={12} /></button>
          {'·'}
          <button type='button' className={css.link} onClick={() => { links.startPicking(feature) }}>{t('link.repick')}</button>
        </div>}
        {isDetailed && item.choice === 'pin' && feature.item.listing === undefined && <Together feature={feature} features={features} names={names} context={context} />}
      </div>
    })}
  </div>
}

/** One scene of a tab: a line saying what it does now, opening to its choices. */
function SceneRow({ feature, features, names, context, isOpen, onToggle }: {
  readonly feature: LinkFeature
  readonly features: readonly LinkFeature[]
  readonly names: Names
  readonly context: CardContext
  readonly isOpen: boolean
  /** Opens this scene, or closes it when it is open. */
  readonly onToggle: (scene: LinkFeature['scene'] | undefined) => void
}) {
  return <>
    <button
      type='button'
      className={`${css.row} ${css.scene}`}
      aria-expanded={isOpen}
      data-oa-link-scene={feature.scene}
      data-shown={feature.hasReceiver}
      style={colorStyle(feature.item)}
      onClick={() => { onToggle(isOpen ? undefined : feature.scene) }}
    >
      <span className={css.chevron}><Icon name={isOpen ? 'general/chevronDown' : 'general/chevronRight'} size={12} /></span>
      <i className={css.dot} />
      <ClassIcon feature={feature} />
      <span className={css.name}>{feature.item.label()}</span>
      <span className={css.summary}>{summaryOf(feature, features, names, context)}</span>
    </button>
    {isOpen && <Choices feature={feature} features={features} names={names} context={context} />}
  </>
}

/** One tab of the card: its head, and when open, its scenes (a tab that opens one kind goes straight to the choices). */
function TabSection({ componentId, isCurrent, features, names, context, isOpen, onToggle }: {
  readonly componentId: ComponentId
  readonly isCurrent: boolean
  readonly features: readonly LinkFeature[]
  readonly names: Names
  readonly context: CardContext
  readonly isOpen: boolean
  /** Opens this tab, or closes it when it is open. */
  readonly onToggle: (componentId: ComponentId | undefined) => void
}) {
  const { stage, t } = context
  const toggle = (): void => { onToggle(isOpen ? undefined : componentId) }
  const own = features.filter(feature => feature.componentId === componentId)
  const [openScene, setOpenScene] = useState<LinkFeature['scene'] | undefined>(undefined)
  const kind = names.kind(componentId)
  if (own.length === 0) {
    return <div className={`${css.row} ${css.tabRow}`} data-linking='false' data-oa-link-tab={componentId} data-oa-link-tab-head='' title={t('link.notLinkingTip', { kind })}>
      <span className={css.chevron} />
      <KindIcon componentId={componentId} context={context} size={14} />
      <span className={css.name}>{names.tab(componentId)}</span>
      <span className={css.end}>{t('link.notLinking')}</span>
    </div>
  }
  const isChanged = own.some(feature => feature.isChanged)
  const classes = own.map(feature => feature.item.label()).join('、')
  const [first] = own
  return <div data-oa-link-tab={componentId}>
    <div
      className={`${css.row} ${css.tabRow}`}
      data-oa-link-tab-head=''
      role='button'
      tabIndex={0}
      aria-expanded={isOpen}
      title={t('link.tabTip', { kind, classes })}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') toggle()
      }}
    >
      <span className={css.chevron}><Icon name={isOpen ? 'general/chevronDown' : 'general/chevronRight'} size={12} /></span>
      <KindIcon componentId={componentId} context={context} size={14} />
      <span className={css.name}>{names.tab(componentId)}</span>
      {isCurrent && <span className={css.current}>{t('link.current')}</span>}
      <span className={css.end}>
        {isChanged && <button
          type='button'
          className={css.reset}
          data-oa-link-reset=''
          onClick={(event) => {
            event.stopPropagation()
            stage.model.links.resetTab(componentId).catch(reportFailure)
          }}
        >{t('link.reset')}</button>}
        {!isOpen && own.map(feature => <i
          key={feature.scene}
          className={css.dot}
          data-oa-link-dot={feature.scene}
          style={colorStyle(feature.item)}
          title={t('link.dotTip', { name: feature.item.label(), state: summaryOf(feature, features, names, context) })}
        />)}
      </span>
    </div>
    {isOpen && own.length === 1 && first !== undefined
      && <Choices feature={first} features={features} names={names} context={context} />}
    {isOpen && own.length > 1 && own.map(feature => <SceneRow
      key={feature.scene}
      feature={feature}
      features={features}
      names={names}
      context={context}
      isOpen={openScene === feature.scene}
      onToggle={setOpenScene}
    />)}
  </div>
}

/** 「开到这张卡的」: the tabs that open into this card; a chip takes the user back to its tab (S9 四). */
function OpenedInto({ cardId, edges, names, context }: {
  readonly cardId: CardId
  readonly edges: readonly LinkEdge[]
  readonly names: Names
  readonly context: CardContext
}) {
  const { t } = context
  const sources = edges.filter(edge => edge.toCard === cardId)
  return <div className={css.footer} data-oa-link-opened-into=''>
    {t('link.openedInto')}
    {sources.length === 0 && <span>{t('link.openedIntoNone')}</span>}
    {sources.map(edge => <SourceChip
      key={edge.fromComponent}
      source={edge.fromComponent}
      items={edge.items}
      label={shortened(names.tab(edge.fromComponent))}
      names={names}
      context={context}
    />)}
  </div>
}

/** Go back to a source tab: the panel closes and the camera brings the source to the user (S9 四 跳回来源). */
function backTo(source: ComponentId, context: CardContext): void {
  context.stage.model.links.showPanel(undefined)
  context.stage.model.reveal(source, { userInitiated: true, focus: true }).catch(reportFailure)
}

/** 「从『来源』打开」: a tab's panel names the tab it was opened from through a link, to go back to it (S9 四). */
function OpenedFrom({ source, cardId, edges, names, context }: {
  readonly source: ComponentId
  readonly cardId: CardId
  readonly edges: readonly LinkEdge[]
  readonly names: Names
  readonly context: CardContext
}) {
  const { t } = context
  // The chip takes the colours of the line it came along; one that no rule sends here any more is plain.
  const items = edges.find(edge => edge.fromComponent === source && edge.toCard === cardId)?.items ?? []
  return <div className={css.footer} data-oa-link-opened-from=''>
    <SourceChip
      source={source}
      items={items}
      label={t('link.openedFrom', { source: shortened(names.tab(source)) })}
      names={names}
      context={context}
    />
  </div>
}

/**
 * A source tab as a chip (S9 四): a dot for each kind of content it sends along, its icon, its name and ⌖; a click
 * goes back to it.
 */
function SourceChip({ source, items, label, names, context }: {
  readonly source: ComponentId
  readonly items: readonly LinkFeature['item'][]
  readonly label: string
  readonly names: Names
  readonly context: CardContext
}) {
  const { t } = context
  return <Tooltip label={t('link.revealSource', { source: names.tab(source) })} portal>
    <button type='button' className={css.chip} data-oa-link-source={source} onClick={() => { backTo(source, context) }}>
      {items.map(item => <i key={item.scene} className={css.dot} style={colorStyle(item)} />)}
      <KindIcon componentId={source} context={context} size={12} />
      {label}
      <Icon name='general/locate' size={12} />
    </button>
  </Tooltip>
}

/**
 * The open panel, placed by its anchor; it closes on Esc and on a press outside it.
 * @param props - the panel the model has open and the card context.
 * @returns the panel.
 */
function LinkPanel({ panel, context }: { readonly panel: OpenLinkPanel; readonly context: CardContext }) {
  const { stage, t } = context
  const links = stage.model.links
  const features = useObserved(links.features)
  const edges = useObserved(links.edges)
  const cards = useObserved(stage.model.drawn)
  const components = useObserved(stage.model.components)
  useObserved(stage.camera.camera)
  const card = cards.find(candidate => candidate.record.id === panel.cardId)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // The list is measured for the placement, and scrolls with the thin scrollbar of OpenAtelier (quiet-scroll).
  const followList = useCallback((element: HTMLDivElement | null) => {
    list.current = element
    return followScrolling(element)
  }, [])
  const [placement, setPlacement] = useState<PopupPlacement | undefined>(undefined)
  const tabIds = card?.tabs.flatMap(tab => tab.kind === 'component' ? [tab.record.id] : []) ?? []
  const shownTabs = panel.componentId === undefined ? tabIds : tabIds.filter(id => id === panel.componentId)
  // 卡片实现规格 20: only the current tab starts open, and none when the current tab opens nothing.
  const current = panel.componentId ?? card?.selected
  const isCurrentLinking = features.some(feature => feature.componentId === current)
  const [openTab, setOpenTab] = useState<ComponentId | undefined>(isCurrentLinking ? current : undefined)
  const names = namesOf(context)

  useLayoutEffect(() => {
    const element = root.current
    const listElement = list.current
    if (element === null || listElement === null) return
    const anchor = anchorOf(panel, element.ownerDocument)
    if (anchor === undefined) return
    const view = element.ownerDocument.defaultView
    const area = { width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 }
    const fixedHeight = element.offsetHeight - listElement.offsetHeight
    const natural = { width: PANEL_WIDTH, height: fixedHeight + listElement.scrollHeight }
    const prefer = panel.componentId === undefined ? 'end' : 'start'
    const next = placePopup(anchor, natural, area, { prefer, gap: PANEL_GAP })
    const isSame = placement !== undefined && JSON.stringify(placement) === JSON.stringify(next)
    if (!isSame) setPlacement(next)
  })

  // The window narrowing or growing places the panel again (卡片实现规格 18 什么时候重算).
  const [, setWindowSize] = useState(0)
  useEffect(() => {
    const view = root.current?.ownerDocument.defaultView
    if (view === null || view === undefined) return undefined
    const onResize = (): void => { setWindowSize(view.innerWidth * view.innerHeight) }
    view.addEventListener('resize', onResize)
    return () => { view.removeEventListener('resize', onResize) }
  }, [])

  useEffect(() => {
    const element = root.current
    if (element === null) return undefined
    const document = element.ownerDocument
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      links.showPanel(undefined)
    }
    const onPress = (event: PointerEvent): void => {
      const isInside = event.target instanceof Node && element.contains(event.target)
      const isOnOpener = event.target instanceof Element && event.target.closest('[data-oa-link-button]') !== null
      if (!isInside && !isOnOpener) links.showPanel(undefined)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPress, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPress, true)
    }
  }, [links])

  if (card === undefined) return null
  const fixedHeight = (root.current?.offsetHeight ?? 0) - (list.current?.offsetHeight ?? 0)
  const listMaxHeight = placement === undefined ? undefined : Math.max(LIST_MIN_HEIGHT, placement.maxHeight - fixedHeight)
  const style: CSSProperties = placement === undefined
    ? { visibility: 'hidden', left: 0, top: 0, width: PANEL_WIDTH }
    : { left: placement.left, top: placement.top, width: placement.width }
  // A tab's panel offers the way back to the tab it was opened from, while that tab is still stored.
  const shownTab = card.tabs.find(tab => tab.kind === 'component' && tab.record.id === panel.componentId)
  const storedFrom = shownTab?.kind === 'component' ? shownTab.record.openedFrom : undefined
  const openedFrom = components.some(component => component.id === storedFrom) ? storedFrom : undefined
  // The source the header names: the card by the tab its name comes from, or the one tab of a tab's panel.
  const sourceTab = panel.componentId ?? stage.model.cardNameOf(card.record.id)?.namedBy ?? current ?? tabIds[0]
  return <div
    ref={root}
    className={css.panel}
    style={style}
    role='dialog'
    aria-label={t('link.title')}
    data-oa-link-panel={panel.cardId}
    // A press in the panel is no press on the canvas: the focused card keeps the focus.
    data-oa-canvas-control=''
    data-vertical={placement?.vertical}
    data-horizontal={placement?.horizontal}
  >
    {placement !== undefined && <span className={css.beak} data-side={placement.vertical} style={{ left: placement.beakX }} />}
    <div className={css.header} data-oa-link-header=''>
      <Icon name='link-chain' size={16} />
      <b>{t('link.title')}</b>
      {sourceTab !== undefined && <span className={css.source}>
        <KindIcon componentId={sourceTab} context={context} size={14} />
        {panel.componentId === undefined ? names.card(card.record.id) : names.tab(sourceTab)}
      </span>}
      <span className={css.spacer} />
      <Tooltip label={t('link.help')} portal>
        <button type='button' className={css.headerButton} data-oa-link-help='' aria-label={t('link.help')}>?</button>
      </Tooltip>
      <button
        type='button'
        className={css.headerButton}
        aria-label={t('link.close')}
        data-oa-link-close=''
        onClick={() => { links.showPanel(undefined) }}
      ><Icon name='general/close' size={12} /></button>
    </div>
    <div ref={followList} className={`${css.list} ${QUIET_SCROLL_CLASS}`} data-oa-link-list='' style={listMaxHeight === undefined ? undefined : { maxHeight: listMaxHeight }}>
      {shownTabs.map(componentId => <TabSection
        key={componentId}
        componentId={componentId}
        isCurrent={componentId === card.selected && panel.componentId === undefined}
        features={features}
        names={names}
        context={context}
        isOpen={openTab === componentId || panel.componentId !== undefined}
        onToggle={setOpenTab}
      />)}
    </div>
    {panel.componentId === undefined && <OpenedInto cardId={card.record.id} edges={edges} names={names} context={context} />}
    {openedFrom !== undefined
      && <OpenedFrom source={openedFrom} cardId={card.record.id} edges={edges} names={names} context={context} />}
  </div>
}

/**
 * The panel the link model has open, if any.
 * @param props - the card context.
 * @returns the panel.
 */
export function LinkPanelLayer({ context }: { readonly context: CardContext }) {
  const panel = useObserved(context.stage.model.links.panel)
  if (panel === undefined) return null
  return <LinkPanel key={panel.cardId + (panel.componentId ?? '')} panel={panel} context={context} />
}

/** The card under a viewport point while picking. */
function cardAt(document: Document, x: number, y: number): HTMLElement | undefined {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-oa-card]') ?? undefined
}

/**
 * Picking the card a scene opens into (S9 二): the card under the pointer lights in the scene's colour with 「开到这张」,
 * the others dim a little; a click on a card picks it, a click beside every card only shakes the hint, Esc stops.
 * @param props - the card context.
 * @returns the highlight, while picking.
 */
export function LinkPickLayer({ context }: { readonly context: CardContext }) {
  const { stage } = context
  const links = stage.model.links
  const picking = useObserved(links.picking)
  const cards = useObserved(stage.model.drawn)
  const camera = useObserved(stage.camera.camera)
  const hovered = useObserved(links.pickPointed)
  const nudges = useObserved(links.pickNudges)
  useEffect(() => {
    if (picking === undefined) return undefined
    const document = globalThis.document
    // The source can disappear before React removes the document listeners.
    const isActive = () => links.picking.getSnapshot() === picking
    const onMove = (event: PointerEvent): void => {
      if (!isActive()) return
      const card = cardAt(document, event.clientX, event.clientY)?.dataset.oaCard
      links.pointPick(card === undefined ? undefined : stage.cardIdOf(card))
    }
    const onPress = (event: PointerEvent): void => {
      if (event.button !== 0 || !isActive()) return
      event.preventDefault()
      event.stopPropagation()
      const card = cardAt(document, event.clientX, event.clientY)?.dataset.oaCard
      if (card === undefined) {
        links.nudgePicking()
        return
      }
      links.finishPicking(stage.cardIdOf(card)).catch(reportFailure)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !isActive()) return
      event.preventDefault()
      event.stopPropagation()
      links.cancelPicking()
    }
    // A press only picks: it must not also focus, drag or open what is under it.
    const swallow = (event: MouseEvent): void => {
      if (!isActive()) return
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('click', swallow, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('click', swallow, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [picking, links, stage])
  if (picking === undefined) return null
  const sourceCard = stage.model.component(picking.componentId)?.cardId
  // Where a card is seen: a pinned card at its own size, any other at the camera's zoom (link-lines: the 56 is the
  // card's own).
  const screenOf = (id: CardId | undefined) => {
    const card = cards.find(candidate => candidate.record.id === id)
    const element = card === undefined ? null : globalThis.document.querySelector(`[data-oa-card="${CSS.escape(card.record.id)}"]`)
    if (card === undefined || element === null) return undefined
    const box = element.getBoundingClientRect()
    return { x: box.left, y: box.top, w: box.width, h: box.height, zoom: card.record.pinned === undefined ? camera.zoom : 1 }
  }
  const from = screenOf(sourceCard)
  const to = hovered === sourceCard ? undefined : screenOf(hovered)
  const preview = from === undefined || to === undefined ? undefined : linkLineShape(from, to, 0)
  const pickHint = picking.item.listing?.pickHint()
  return <>
    {pickHint !== undefined && <div key={nudges} className={css.pickStrip} role='status' data-oa-link-pick-strip=''>
      {pickHint}<span>{context.t('link.pickCancel')}</span>
    </div>}
    {preview !== undefined && <svg className={css.pickLines} style={colorStyle(picking.item)} data-oa-link-pick-line=''>
      <path className={css.linePreview} d={preview.path} />
      <circle className={css.lineEnd} cx={preview.start.x} cy={preview.start.y} r={3} />
      <polygon className={css.lineEnd} points={preview.arrow} />
    </svg>}
  </>
}

function reportFailure(error: unknown): void {
  console.error('canvas: a link change failed', error)
}
