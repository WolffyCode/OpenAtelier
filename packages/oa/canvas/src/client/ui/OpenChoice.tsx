/**
 * 「去哪一张」 on the canvas (S9 规则表「新卡开在哪」, S11 2.10): an open the user made of something several open cards of
 * the canvas shown already show waits for a pick (the model's `openChoice`), and the canvas asks with the shell's chooser,
 * where the pointer was, placed as every popup is (卡片实现规格 18). It lists the cards on top first and picks the top
 * one; 1～9 go straight to one, ↑↓ move, ↩ goes, Esc and a press outside give it up. There is no 「新建卡片打开」:
 * ⇧ 点 opens anew.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import { PlaceChooser, type PlaceChoiceRow } from '@openatelier/shell/client/place-chooser'
import { iconNamed } from '@openatelier/ui-brand/client/icons'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { FocusTarget, PlaceDescription } from '../../contract.ts'
import { placePopup } from '../../layout/popup-placement.ts'
import type { Point } from '../../layout/world.ts'
import type { OpenChoice } from '../canvas-model.ts'
import { POINTER_MENU_GAP } from '../stage.ts'
import type { CardContext } from './CardContent.tsx'
import type { StageInjected } from './CanvasStage.tsx'
import css from './Link.module.css'
import { useObserved } from './use-observed.ts'

/** The shown canvas as its button names it: the chooser's one group. */
export interface CanvasLabel {
  readonly name: string
  readonly color: ProjectColorName
}

/** The number keys reach the first nine. */
const MOST_NUMBERED = 9
/** What the tests and the probes find the chooser and its choices by. */
const CHOOSER_MARKS = { chooser: 'data-oa-open-chooser', choice: 'data-oa-open-choice' } as const
/** Halves, for the middle of the canvas when the pointer is not on it. */
const HALF = 2

/** One card the open can go to: the tab showing it and how the canvas describes its place. */
interface Choice {
  readonly target: FocusTarget
  readonly place: PlaceDescription
}

/**
 * @param props - the card context and the shown canvas's name.
 * @returns the chooser while an open waits for a pick, else nothing.
 */
export function OpenChoiceLayer({ context, useCanvasLabel }: { readonly context: CardContext } & Pick<InjectFace<StageInjected>, 'useCanvasLabel'>) {
  const choice = useObserved(context.stage.model.openChoice)
  const label = useCanvasLabel(shown => shown)
  if (choice === undefined || label === undefined) return null
  return <OpenChooser choice={choice} label={label} context={context} />
}

function OpenChooser({ choice, label, context }: {
  readonly choice: OpenChoice
  readonly label: CanvasLabel
  readonly context: CardContext
}) {
  const { model } = context.stage
  const root = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState(0)
  const [asked, setAsked] = useState<{ readonly choice: OpenChoice; readonly at: Point }>()
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' })
  const canvasId = model.currentCanvas.getSnapshot()
  const choices: Choice[] = choice.candidates.flatMap((target) => {
    const place = model.describePlace({ canvasId, ...target })
    return place === undefined ? [] : [{ target, place }]
  })
  const count = choices.length
  const words = model.whereChooserWords(choices[0]?.place.name.tab ?? '', count)
  const rows: PlaceChoiceRow[] = choices.map(({ place }) => {
    const said = model.placeWords(place)
    return { glyph: iconNamed(place.glyph), name: place.name.tab, where: said.where, state: said.state }
  })

  // Where the pointer was when this open asked: the chooser stays there while the pointer goes on to it.
  useLayoutEffect(() => {
    if (asked?.choice === choice) return
    const stage = root.current?.closest<HTMLElement>('[data-oa-canvas]')?.getBoundingClientRect()
    /* v8 ignore next -- the chooser is drawn in the stage */
    if (stage === undefined) return
    const pointer = context.stage.pointerOverArea()
    const at = pointer === undefined
      ? { x: stage.left + stage.width / HALF, y: stage.top + stage.height / HALF }
      : { x: stage.left + pointer.x, y: stage.top + pointer.y }
    setAsked({ choice, at })
    setSelected(0)
  }, [asked, choice, context.stage])
  // Placed as every popup is: below the pointer when it fits, else above; held inside the window (卡片实现规格 18).
  useLayoutEffect(() => {
    const element = root.current
    if (element === null || asked === undefined) return
    const view = element.ownerDocument.defaultView
    const area = { width: view?.innerWidth ?? 0, height: view?.innerHeight ?? 0 }
    const natural = { width: element.offsetWidth, height: element.offsetHeight }
    const anchor = { left: asked.at.x, top: asked.at.y, right: asked.at.x, bottom: asked.at.y }
    const placed = placePopup(anchor, natural, area, { prefer: 'start', gap: POINTER_MENU_GAP })
    const isSame = style.left === placed.left && style.top === placed.top && style.maxHeight === placed.maxHeight
    if (!isSame) setStyle({ left: placed.left, top: placed.top, maxHeight: placed.maxHeight })
  })

  const pickAt = useCallback((index: number) => {
    const chosen = choices[index]
    if (chosen === undefined) return
    model.pickOpenChoice(chosen.target.componentId).catch((error: unknown) => {
      console.error('canvas: going to the card picked failed', error)
    })
  }, [choices, model])
  const dismiss = useCallback(() => { model.dismissOpenChoice() }, [model])
  useEffect(() => {
    // The keys come here first, wherever the keyboard is: the chooser asks over the canvas (画布交互规格 5).
    const keyDown = (event: KeyboardEvent): void => {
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
    const pressOutside = (event: PointerEvent): void => {
      const isInside = event.target instanceof Node && root.current?.contains(event.target) === true
      if (!isInside) dismiss()
    }
    window.addEventListener('keydown', keyDown, true)
    window.addEventListener('pointerdown', pressOutside, true)
    return () => {
      window.removeEventListener('keydown', keyDown, true)
      window.removeEventListener('pointerdown', pressOutside, true)
    }
  }, [count, dismiss, pickAt, selected])

  return <div ref={root} className={css.openChooser} style={style} data-oa-canvas-control=''>
    <PlaceChooser
      head={words.head}
      sub={words.sub}
      groups={[{ canvas: label, note: words.current, rows }]}
      selected={selected}
      foot={[
        { keys: `1～${String(count)}`, label: words.pick },
        { keys: '↩', label: words.go },
        { keys: 'Esc', label: words.back },
      ]}
      marks={CHOOSER_MARKS}
      onSelect={setSelected}
      onPick={pickAt}
    />
  </div>
}
