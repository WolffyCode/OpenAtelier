/** The dialog over one picker: it draws the picker's state and hands it what is pressed and typed. */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useObserved } from '@openatelier/canvas/client/use-observed'
import { followScrolling, QUIET_SCROLL_CLASS } from '@openatelier/ui-brand/client/quiet-scroll'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import type { DialogControls, PickerKeyName } from '../keys.ts'
import { isPath } from '../model/paths.ts'
import type { Picker, PickerState } from '../model/picker.ts'
import { ColumnsView } from './ColumnsView.tsx'
import { Footer, PathBar } from './Footer.tsx'
import { IconsView } from './IconsView.tsx'
import { ListView } from './ListView.tsx'
import { InPlaceOfItems, Notice, Progress } from './Messages.tsx'
import type { OpenMenu } from './parts.tsx'
import { useResizing, type DraggedEdge } from './resizing.ts'
import { isShowingResults, openResult, Results, resultsOf } from './Results.tsx'
import { Sidebar } from './Sidebar.tsx'
import { TakenQuestion } from './TakenQuestion.tsx'
import { Toolbar } from './Toolbar.tsx'
import type { PickerTranslate } from './words.ts'
import css from './picker.module.css'

/** The dialog's `data-shortcut-modal`: its keys go before the application's commands. */
export const PICKER_MODAL = 'openatelier.file-picker'

/** What the dialog is given besides the picker. */
export interface PickerDialogPorts {
  readonly capsOf: (key: PickerKeyName) => readonly string[]
  readonly openMenu: OpenMenu
  /** Takes what the picker's keys do to the dialog while it is drawn. */
  readonly bindControls: (controls: DialogControls) => () => void
}

const LOOKS_FURTHER_AFTER_MS = 120
const KEYBOARD_MENU_INSET_PX = 24
const EDGES: readonly DraggedEdge[] = ['right', 'bottom', 'corner']
const NO_RESULT = -1

/** Which result the arrow keys are at; none again once other results are drawn. */
function useActiveResult(state: PickerState): readonly [number, (active: number) => void] {
  const subject = `${state.query}\n${state.tag?.tag ?? ''}`
  const [active, setActive] = useState({ subject, index: NO_RESULT })
  const go = useCallback((index: number): void => { setActive({ subject, index }) }, [subject])
  return [active.subject === subject ? active.index : NO_RESULT, go]
}

/** The keys that go through the results. @returns whether the press was one. */
function pressInResults(
  event: KeyboardEvent, picker: Picker, state: PickerState, active: number, setActive: (active: number) => void,
): boolean {
  const results = resultsOf(state)
  const typed = state.query.trim()
  switch (event.key) {
    case 'ArrowDown': setActive(Math.min(results.length - 1, active + 1)); return true
    case 'ArrowUp': setActive(Math.max(NO_RESULT, active - 1)); return true
    case 'Enter': {
      const result = results[Math.max(0, active)]
      if (active === NO_RESULT && isPath(typed)) void picker.goToPath(typed)
      else if (result !== undefined) openResult(picker, result)
      return true
    }
    case 'Escape':
      if (typed === '') picker.leaveTag()
      else picker.setQuery('')
      return true
    default: return false
  }
}

/** The keys of the folder shown. @returns whether the press was one. */
function pressInFolder(event: KeyboardEvent, picker: Picker, state: PickerState, across: number): boolean {
  const { look, selection } = state
  const isStretching = event.shiftKey
  const line = look.view === 'icons' ? across : 1
  const move = (by: number): true => {
    picker.moveFocus({ by, isStretching })
    return true
  }
  switch (event.key) {
    case 'ArrowDown': return move(line)
    case 'ArrowUp': return move(-line)
    case 'ArrowRight':
      if (look.view === 'icons') return move(1)
      picker.goRight()
      return true
    case 'ArrowLeft':
      if (look.view === 'icons') return move(-1)
      picker.goLeft()
      return true
    case 'Enter':
      if (picker.options.mode === 'directory') picker.confirm()
      else picker.open()
      return true
    case 'Escape':
      // One item stays selected and the dialog closes; several are let go first.
      if (selection.paths.size < 2) return false
      picker.clearSelection()
      return true
    default:
      // `Tab`, `F2` and the like are no letters; an emoji is two units.
      if (/^[\w]{2,}$/u.test(event.key)) return false
      picker.typeLetter(event.key, event.timeStamp)
      return true
  }
}

function FolderView({ picker, state, t, openMenu, onAcross }: {
  readonly picker: Picker
  readonly state: PickerState
  readonly t: PickerTranslate
  readonly openMenu: OpenMenu
  readonly onAcross: (across: number) => void
}): ReactNode {
  switch (state.look.view) {
    case 'icons': return <IconsView picker={picker} state={state} t={t} openMenu={openMenu} onAcross={onAcross} />
    case 'columns': return <ColumnsView picker={picker} state={state} t={t} openMenu={openMenu} />
    case 'list': return <ListView picker={picker} state={state} t={t} openMenu={openMenu} />
  }
}

/** Put the keyboard into the search field once what was put into it is drawn. */
function focusBehind(field: HTMLInputElement | null): void {
  requestAnimationFrame(() => {
    field?.focus({ preventScroll: true })
    field?.setSelectionRange(field.value.length, field.value.length)
  })
}

/**
 * Draw a picker.
 * @param props - the picker, the dictionary, and what the dialog is given besides.
 * @returns the dialog over the window.
 */
export function PickerDialog({ picker, t, capsOf, openMenu, bindControls }: PickerDialogPorts & {
  readonly picker: Picker
  readonly t: PickerTranslate
}): ReactNode {
  const state = useObserved(picker.state)
  const dialog = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const [across, setAcross] = useState(1)
  const [active, setActive] = useActiveResult(state)
  const { query, look, arrivals } = state
  useModalLayer(dialog, true, () => { picker.cancel() })
  useEffect(() => followScrolling(dialog.current), [])
  useEffect(() => {
    if (query.trim() === '') return undefined
    const timer = setTimeout(() => { void picker.lookFurther() }, LOOKS_FURTHER_AFTER_MS)
    return () => { clearTimeout(timer) }
  }, [picker, query])
  const isTyped = query !== ''
  const focusContent = useCallback((): void => { content.current?.focus({ preventScroll: true }) }, [])
  // The keyboard goes on in the folder a result led to.
  useEffect(focusContent, [focusContent, arrivals])
  const controls = useMemo((): DialogControls => ({
    focusSearch: () => { focusBehind(searchField.current) },
    newFolder: () => { picker.startNew(true, t('new.folderName')) },
    openMenu: () => {
      const { selection } = picker.state.getSnapshot()
      const selected = content.current?.querySelector('[role="option"][aria-selected="true"]')?.getBoundingClientRect()
      const around = content.current?.getBoundingClientRect()
      if (around === undefined) return
      const box = selected ?? around
      const y = selected === undefined ? box.top + KEYBOARD_MENU_INSET_PX : box.bottom
      openMenu(selected === undefined ? undefined : [...selection.paths], { x: box.left + KEYBOARD_MENU_INSET_PX, y })
    },
  }), [picker, openMenu, t])
  useEffect(() => bindControls(controls), [bindControls, controls])
  const { style, begin } = useResizing(dialog, look.size, (size) => { picker.setSize(size) })

  const onSearchKey = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
    const completes = event.key === 'Tab' && !event.shiftKey && isPath(query.trim())
    if (completes) void picker.completePath()
    else if (event.key === 'Escape' && !isTyped) focusContent()
    else if (!pressInResults(event, picker, state, active, setActive)) return
    event.preventDefault()
  }, [picker, state, query, isTyped, active, setActive, focusContent])
  const onContentKey = (event: KeyboardEvent): void => {
    const isElsewhere = event.target !== event.currentTarget
    if (isElsewhere || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
    const isTaken = isShowingResults(state)
      ? pressInResults(event, picker, state, active, setActive)
      : pressInFolder(event, picker, state, across)
    if (isTaken) event.preventDefault()
  }
  const { title, subtitle } = picker.options
  return (
    <div className={css.root}>
      <div className={css.mask} aria-hidden onClick={() => { picker.cancel() }} />
      <div ref={dialog} className={`${V1_TOKENS_CLASS} ${QUIET_SCROLL_CLASS} ${css.dialog}`} style={style} role="dialog" aria-modal="true"
        aria-labelledby={titleId} tabIndex={-1} data-shortcut-modal={PICKER_MODAL} data-oa-file-picker={picker.options.mode}>
        <header className={css.header}><h2 id={titleId}>{title}</h2>{subtitle !== undefined && <span>{subtitle}</span>}</header>
        <div className={css.body}>
          <Sidebar picker={picker} state={state} t={t} />
          <div className={css.main}>
            <Toolbar picker={picker} state={state} t={t} capsOf={capsOf} searchField={searchField} onSearchKey={onSearchKey} />
            <Progress state={state} t={t} />
            <div ref={content} className={css.content} tabIndex={0} data-modal-autofocus="" data-oa-picker-content data-busy={state.busy !== undefined || undefined}
              onKeyDown={onContentKey} onMouseDown={(event) => { if (!(event.target instanceof HTMLInputElement)) focusContent() }}
              onContextMenu={(event) => {
                event.preventDefault()
                if (!isShowingResults(state)) openMenu(undefined, { x: event.clientX, y: event.clientY })
              }}>
              {isShowingResults(state)
                ? <Results picker={picker} state={state} t={t} active={active} />
                : (
                  <>
                    {state.listing.status !== 'failed' && <FolderView picker={picker} state={state} t={t} openMenu={openMenu} onAcross={setAcross} />}
                    {(look.view !== 'columns' || state.listing.status === 'failed') && (
                      <InPlaceOfItems picker={picker} state={state} t={t} hiddenKey={capsOf('toggleHidden').join('')} />
                    )}
                  </>
                )}
              <Notice picker={picker} state={state} t={t} />
            </div>
            <PathBar picker={picker} state={state} t={t} />
          </div>
        </div>
        <Footer picker={picker} state={state} t={t} />
        {EDGES.map(edge => (
          <i key={edge} className={css.edge} data-edge={edge} title={edge === 'corner' ? t('resize') : undefined} aria-hidden
            onPointerDown={(event) => { begin(edge, event) }} onDoubleClick={() => { picker.setSize(undefined) }} />
        ))}
        {state.taken !== undefined && <TakenQuestion name={state.taken} picker={picker} t={t} />}
      </div>
    </div>
  )
}
