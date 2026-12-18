/**
 * 「去哪一张」(S11 2.10): a notice whose Session is open in several cards asks which one before going. It pops beside
 * the notice center on the side toward the canvas, top aligned with the row pressed, 8 from the panel; the last card
 * used is picked first. 1～9 go straight to one, ↑↓ move, ↩ goes, Esc goes back to the center.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties } from 'react'
import type { ContentPlace, WhereChooserWords } from '@openatelier/canvas/client/contract'
import { PlaceChooser, type PlaceChoiceGroup } from '@openatelier/shell/client/place-chooser'
import css from './NoticeCenter.module.css'

/** From the panel's edge to the chooser's (S11 2.10). */
const PANEL_GAP_PX = 8
/** The chooser's width (S11 2.10). */
const CHOOSER_WIDTH_PX = 340
/** The number keys reach the first nine. */
const MOST_NUMBERED = 9
/** What the tests and the probes find the chooser and its choices by. */
const CHOOSER_MARKS = { chooser: 'data-oa-notice-chooser', choice: 'data-oa-notice-choice' } as const

/** A notice asking which card: its title, its places in the order they are numbered, and the one picked first. */
export interface WhereAsking {
  readonly title: string
  readonly groups: readonly PlaceChoiceGroup[]
  readonly places: readonly ContentPlace[]
  readonly preferred: number
  /** The words around it, the canvas's (S11 2.10). */
  readonly words: WhereChooserWords
  /** The row pressed, which the chooser lines up with. */
  readonly row: HTMLElement
}

/**
 * @param panel - the notice center.
 * @param row - the row pressed.
 * @returns where the chooser goes: beside the panel toward the canvas, its top at the row's.
 */
function placeBeside(panel: HTMLElement, row: HTMLElement): CSSProperties {
  const panelBox = panel.getBoundingClientRect()
  const isPanelOnLeft = panelBox.left + panelBox.width / 2 < window.innerWidth / 2
  const left = isPanelOnLeft ? panelBox.right + PANEL_GAP_PX : panelBox.left - PANEL_GAP_PX - CHOOSER_WIDTH_PX
  return { left, top: row.getBoundingClientRect().top }
}

/**
 * @param props - what asks (with the words around it), the center it pops beside, and what a pick and Esc do.
 * @returns the chooser.
 */
export function WhereChooser({ asking, panel, pick, dismiss }: {
  readonly asking: WhereAsking
  readonly panel: HTMLElement | null
  readonly pick: (place: ContentPlace) => void
  readonly dismiss: () => void
}) {
  const [selected, setSelected] = useState(asking.preferred)
  const [place, setPlace] = useState<CSSProperties>()
  const count = asking.places.length
  useLayoutEffect(() => {
    if (panel !== null) setPlace(placeBeside(panel, asking.row))
  }, [panel, asking.row])
  const pickAt = useCallback((index: number) => {
    const chosen = asking.places[index]
    if (chosen !== undefined) pick(chosen)
  }, [asking.places, pick])
  useEffect(() => {
    // The keys come here before the center's rows: the chooser asks over them.
    const keyDown = (event: KeyboardEvent) => {
      const number = Number(event.key)
      const isNumber = Number.isInteger(number) && number >= 1 && number <= Math.min(count, MOST_NUMBERED)
      const handlers: Partial<Record<string, () => void>> = {
        ArrowDown: () => { setSelected(current => (current + 1) % count) },
        ArrowUp: () => { setSelected(current => (current + count - 1) % count) },
        Enter: () => { pickAt(selected) },
        Escape: dismiss,
      }
      const handle = isNumber ? () => { pickAt(number - 1) } : handlers[event.key]
      if (handle === undefined || event.metaKey || event.ctrlKey || event.altKey) return
      event.preventDefault()
      event.stopPropagation()
      handle()
    }
    window.addEventListener('keydown', keyDown, true)
    return () => { window.removeEventListener('keydown', keyDown, true) }
  }, [count, dismiss, pickAt, selected])
  return <PlaceChooser
    head={asking.words.head}
    sub={asking.words.sub}
    groups={asking.groups}
    selected={selected}
    foot={[
      { keys: `1～${String(count)}`, label: asking.words.pick },
      { keys: '↩', label: asking.words.go },
      { keys: 'Esc', label: asking.words.back },
    ]}
    marks={CHOOSER_MARKS}
    className={css.whereChooser}
    style={place}
    onSelect={setSelected}
    onPick={pickAt}
  />
}
