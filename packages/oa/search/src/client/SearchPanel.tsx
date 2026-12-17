/**
 * The search panel (E4, S12 二): at the top centre of the window, the input on top, the tabs under it, the rows, and
 * a footer that says what ↩ does. It draws {@link SearchModel} only and sends it the keys; Esc and a press outside it
 * close it (S12 一.2).
 * @module
 */
import { Component, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Icon, iconNamed, type IconName } from '@openatelier/ui-brand/client/icons'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'
import { SEARCH_OPENER_ATTRIBUTE, type SearchItem } from '../contract.ts'
import type { MatchRange } from './matching.ts'
import type { SearchChoiceView, SearchModel, SearchView } from './search-model.ts'
import css from './SearchPanel.module.css'

/** The canvas the panel searches, for its「只搜」mark. */
export interface SearchCanvasLabel {
  readonly name: string
  readonly color: string
}

/** What the panel registration injects. */
export type SearchPanelInjected = {
  readonly model: SearchModel
  readonly hooks: {
    readonly view: HostObservable<SearchView>
    readonly canvasLabel: HostObservable<SearchCanvasLabel | undefined>
  }
}

/**
 * A text with its matched runs painted in the match colors (S12 二).
 * @param props - the text and where it matched.
 * @returns the text.
 */
function Highlighted({ text, ranges }: { readonly text: string; readonly ranges: readonly MatchRange[] }) {
  const parts: ReactNode[] = []
  let at = 0
  for (const range of ranges) {
    if (range.start > at) parts.push(text.slice(at, range.start))
    parts.push(<mark key={range.start} className={css.match}>{text.slice(range.start, range.end)}</mark>)
    at = range.end
  }
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

/** A row's icon (搜索.html .prow .ic). */
const ROW_ICON_PX = 16
/** The icon of a mark at a row's right and of what ↩ does in the footer (.prow .m .ic, .pfoot .hint .ic). */
const MARK_ICON_PX = 13

/** One key cap of the hints. */
function Key({ children }: { readonly children: string }) {
  return <kbd className={css.key}>{children}</kbd>
}

/**
 * Close the panel on a press outside it, except on what opens it.
 * @param panel - the panel.
 * @param close - how it closes.
 */
function useCloseOnOutsidePress(panel: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    const element = panel.current
    /* v8 ignore next -- the effect runs after the panel mounted */
    if (element === null) return undefined
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node) || element.contains(target)) return
      if (target instanceof Element && target.closest(`[${SEARCH_OPENER_ATTRIBUTE}]`) !== null) return
      close()
    }
    element.ownerDocument.addEventListener('pointerdown', onPointerDown, { capture: true })
    return () => { element.ownerDocument.removeEventListener('pointerdown', onPointerDown, { capture: true }) }
  }, [panel, close])
}

/**
 * The open panel.
 * @param props - the model, the view and the copy.
 * @returns the panel.
 */
function OpenPanel({ model, view, canvasLabel, t }: {
  readonly model: SearchModel
  readonly view: SearchView
  readonly canvasLabel: SearchCanvasLabel | undefined
} & PropsLocale<'oaSearch'>) {
  // The panel and the chooser beside it are one place for presses: a press on either does not close the panel.
  const area = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useCloseOnOutsidePress(area, () => { model.close() })
  useEffect(() => { input.current?.focus() }, [view.tabId, view.steps.length])
  const selection = model.selection()
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    // In the chooser a number key goes to that row at once (S12 5.1).
    const isPick = view.choice !== undefined && /^[1-9]$/u.test(event.key)
    const keys: Record<string, (() => void) | undefined> = {
      Tab: () => { model.turnTab(event.shiftKey ? -1 : 1) },
      ArrowDown: () => { model.moveSelection(1) },
      ArrowUp: () => { model.moveSelection(-1) },
      Enter: () => { model.activate() },
      Escape: () => { model.escape() },
      Backspace: view.text === '' && view.steps.length > 0 ? () => { model.back() } : undefined,
    }
    const act = isPick ? () => { model.pickChoice(Number(event.key)) } : keys[event.key]
    if (act === undefined) return
    event.preventDefault()
    // The panel owns these keys: Esc here must not reach a card or the canvas under it.
    event.stopPropagation()
    act()
  }
  const isInStep = view.steps.length > 0
  return <div ref={area} className={css.area}>
    <div className={css.panel} role='dialog' aria-label={t('panel.label')} data-oa-search=''>
      <div className={css.field}>
        <Icon name='general/search' size={16} className={css.fieldIcon} />
        {view.steps.map(step => <span key={step} className={css.crumb}>
          <Icon name='general/layout' size={12} />
          {step}
        </span>)}
        <input
          ref={input}
          className={css.input}
          value={view.text}
          // In a step the crumb says what is chosen (S12 图 07); the placeholder stays the list's name.
          placeholder={isInStep ? undefined : view.placeholder}
          spellCheck={false}
          onChange={(event) => { model.setText(event.currentTarget.value) }}
          onKeyDown={onKeyDown}
        />
        {!isInStep && <span className={css.fieldHint}><Key>{t('key.tab')}</Key><Key>{t('key.shiftTab')}</Key>{t('input.turnTabs')}</span>}
      </div>
      {!isInStep && <div className={css.tabs} role='tablist'>
        {view.tabs.map(tab => <button
          key={tab.id}
          type='button'
          role='tab'
          className={css.tab}
          aria-selected={tab.id === view.tabId}
          onPointerDown={(event) => { event.preventDefault() }}
          onClick={() => { model.showTab(tab.id) }}
        >{tab.label}{tab.fromPlugin && <span className={css.pluginMark}>{t('tab.plugin')}</span>}</button>)}
        {canvasLabel !== undefined && <span className={css.scope}>
          <span className={css.scopeColor} style={{ background: projectColorVar(canvasLabel.color) }} />
          {t('scope.only', { name: canvasLabel.name })}
        </span>}
      </div>}
      {/* Card material (S12 二), not a menu: the rows are a plain list the input drives, the selected one marked current. */}
      <div className={css.results} aria-label={view.placeholder}>
        {view.heading !== undefined && <div className={css.heading} data-oa-search-heading=''>{view.heading}</div>}
        {view.emptyHint !== undefined && <div className={css.notice}>{view.emptyHint}</div>}
        {view.emptyHint === undefined && view.rows.length === 0 && <div className={css.notice}>{t('results.none')}</div>}
        {view.emptyHint === undefined && view.rows.map((row, index) => <RowBoundary key={row.item.id} title={row.item.keys.title}>
          <ResultRow
            model={model}
            index={index}
            item={row.item}
            title={row.title}
            subtitle={row.subtitle}
            isChild={row.depth === 1}
            isSelected={index === view.selected}
          />
        </RowBoundary>)}
      </div>
      <div className={css.footer}>
        <span className={css.footerKeys}>
          <Key>↑↓</Key>{t('footer.select')}
          <Key>↩</Key>{isInStep ? t('footer.choose') : t('footer.open')}
          {isInStep ? <><Key>⌫</Key>{t('footer.back')}</> : <><Key>{t('key.tab')}</Key>{t('footer.turnTabs')}</>}
        </span>
        {selection?.describe !== undefined && <span className={css.footerAction}>
          <Icon name={iconNamed(selection.describe.icon)} size={MARK_ICON_PX} className={css.actionIcon} />
          {selection.describe.text}
        </span>}
      </div>
    </div>
    {view.choice !== undefined && <Chooser model={model} choice={view.choice} canvasLabel={canvasLabel} t={t} />}
  </div>
}

/**
 * The「已经开着」chooser (S12 5.1): to the right of the panel, the places on the canvas shown, then a new card.
 * @param props - the model, what it asks, the canvas and the copy.
 * @returns the chooser.
 */
function Chooser({ model, choice, canvasLabel, t }: {
  readonly model: SearchModel
  readonly choice: SearchChoiceView
  readonly canvasLabel: SearchCanvasLabel | undefined
} & PropsLocale<'oaSearch'>) {
  const newCard = choice.places.length
  return <div className={css.chooser} role='dialog' aria-label={choice.head} data-oa-search-chooser=''>
    <div className={css.chooserHead}>
      <Icon name='sync-cards' size={14} className={css.chooserHeadIcon} />
      <span>{choice.head}</span>
      <small className={css.chooserSub}>{choice.sub}</small>
    </div>
    {canvasLabel !== undefined && <div className={css.chooserCanvas}>
      <span className={css.chooserCanvasColor} style={{ background: projectColorVar(canvasLabel.color) }} />
      <b>{canvasLabel.name}</b>
      <small className={css.chooserSub}>{t('choice.currentCanvas')}</small>
    </div>}
    {choice.places.map((place, index) => <ChoiceRow
      key={`${String(index)}:${place.name}`}
      model={model}
      index={index}
      isSelected={index === choice.selected}
      glyph={place.glyph}
      name={place.name}
      where={place.where}
      state={place.state}
    />)}
    <div className={css.chooserSeparator} />
    <ChoiceRow
      model={model}
      index={newCard}
      isSelected={newCard === choice.selected}
      glyph='general/add'
      name={t('choice.newCard')}
      where={t('choice.newCardWhere')}
      state=''
    />
    <div className={css.chooserFooter}>
      <span><Key>{`1～${String(newCard + 1)}`}</Key>{t('choice.pick')}</span>
      <span><Key>↩</Key>{t('choice.go')}</span>
      <span><Key>{t('key.esc')}</Key>{t('choice.back')}</span>
    </div>
  </div>
}

/**
 * One row of the chooser: its number, the glyph, the name and where it is, and its state.
 * @param props - the model, the row, and what it shows.
 * @returns the row.
 */
function ChoiceRow({ model, index, isSelected, glyph, name, where, state }: {
  readonly model: SearchModel
  readonly index: number
  readonly isSelected: boolean
  readonly glyph: IconName
  readonly name: string
  readonly where: string
  readonly state: string
}) {
  return <div
    className={css.choiceRow}
    aria-current={isSelected ? 'true' : undefined}
    data-selected={isSelected ? '' : undefined}
    data-oa-search-choice={index}
    onPointerMove={isSelected ? undefined : () => { model.selectChoice(index) }}
    onPointerDown={(event) => { event.preventDefault() }}
    onClick={() => { model.pickChoice(index + 1) }}
  >
    <span className={css.choiceKey}>{index + 1}</span>
    <span className={css.rowIcon}><Icon name={glyph} size={14} /></span>
    <span className={css.choiceText}><b>{name}</b><small>{where}</small></span>
    <span className={css.choiceState}>{state}</span>
  </div>
}

/**
 * One row's guard: a plugin's row that throws while it draws shows the warning in its place, and only that row breaks;
 * the panel and the other tabs go on (as the canvas draws a kind it cannot).
 */
class RowBoundary extends Component<{ readonly title: string; readonly children: ReactNode }, { readonly hasFailed: boolean }> {
  override state = { hasFailed: false }

  static getDerivedStateFromError(): { readonly hasFailed: boolean } {
    return { hasFailed: true }
  }

  override componentDidCatch(error: unknown): void {
    console.error('search: a row could not draw', error)
  }

  override render(): ReactNode {
    if (!this.state.hasFailed) return this.props.children
    return <div className={css.row} data-oa-search-row-failed=''>
      <span className={css.rowIcon}><Icon name='status/warning' size={ROW_ICON_PX} /></span>
      <span className={css.rowTitle}>{this.props.title}</span>
    </div>
  }
}

/**
 * One row: the provider's parts in the host's frame, the matched runs painted; a child row sits indented under its
 * item. Pointing at it selects it; a click opens it as ↩ does.
 * @param props - the model, the row and where it is, and whether it is selected.
 * @returns the row.
 */
function ResultRow({ model, index, item, title, subtitle, isChild, isSelected }: {
  readonly model: SearchModel
  readonly index: number
  readonly item: SearchItem
  readonly title: readonly MatchRange[]
  readonly subtitle: readonly MatchRange[]
  readonly isChild: boolean
  readonly isSelected: boolean
}) {
  const parts = model.rowOf(item)
  return <div
    className={isChild ? css.childRow : css.row}
    aria-current={isSelected ? 'true' : undefined}
    data-selected={isSelected ? '' : undefined}
    data-oa-search-row={item.id}
    onPointerMove={isSelected ? undefined : () => { model.select(index) }}
    onPointerDown={(event) => { event.preventDefault() }}
    onClick={() => { model.activate() }}
  >
    {parts?.stripe !== undefined && <span className={css.stripe} style={{ background: parts.stripe }} />}
    {parts !== undefined && <span
      className={css.rowIcon}
      data-accent={parts.isIconAccent === true ? '' : undefined}
      data-spinning={parts.icon === 'spinner' ? '' : undefined}
    >
      <Icon name={iconNamed(parts.icon)} size={ROW_ICON_PX} />
    </span>}
    <span className={css.rowTitle}><Highlighted text={item.keys.title} ranges={title} /></span>
    {item.keys.subtitle !== undefined && <span className={css.rowSubtitle}>
      <Highlighted text={item.keys.subtitle} ranges={subtitle} />
    </span>}
    <span className={css.rowRight}>
      {parts?.right?.map(badge => <span key={badge.label} className={css.badge} data-tone={badge.tone} data-look={badge.look}>
        {badge.look === 'dot' && <span className={css.badgeDot} />}
        {badge.icon !== undefined && <Icon name={iconNamed(badge.icon)} size={MARK_ICON_PX} />}{badge.label}
      </span>)}
      {parts?.keys !== undefined && parts.keys.length > 0 && <span className={css.rowKeys}>
        {parts.keys.map(key => <Key key={key}>{key}</Key>)}
      </span>}
    </span>
  </div>
}

/**
 * The panel in the shell's overlay: nothing while closed.
 * @param props - the model, its view, the canvas searched and the copy.
 * @returns the panel.
 */
export function SearchPanel({ model, useView, useCanvasLabel, t }: InjectFace<SearchPanelInjected> & PropsLocale<'oaSearch'>) {
  const view = useView(value => value)
  const canvasLabel = useCanvasLabel(value => value)
  if (!view.isOpen) return null
  return <OpenPanel model={model} view={view} canvasLabel={canvasLabel} t={t} />
}
