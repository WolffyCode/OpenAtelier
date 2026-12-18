/**
 * What the「去哪一张」chooser lists for a notice whose Session is open in several cards (S11 2.10): the cards grouped by
 * canvas, the canvas shown first and the others in the canvas list's order, each said in the canvas's words for the
 * place (`placeWords`). Pure, so the order and the words are tested apart from the drawing.
 * @module
 */
import type { CanvasSummary } from '@openatelier/canvas/client/canvases-contract'
import type { ContentPlace, PlaceDescription, PlaceWords, WhereChooserWords } from '@openatelier/canvas/client/contract'
import type { CanvasId } from '@openatelier/canvas/types'
import type { PlaceChoiceGroup, PlaceChoiceRow } from '@openatelier/shell/client/place-chooser'
import { iconNamed } from '@openatelier/ui-brand/client/icons'

/** The chooser's groups, and the places in the order its choices are numbered. */
export interface WhereChoices {
  readonly groups: readonly PlaceChoiceGroup[]
  readonly places: readonly ContentPlace[]
}

/**
 * @param input - the places the notice is open in, how the canvas describes and says one, the groups' notes, the
 *   canvases and the one shown.
 * @returns the groups and the numbered places; a place the canvas no longer knows is left out.
 */
export function whereChoices(input: {
  readonly places: readonly ContentPlace[]
  readonly describe: (place: ContentPlace) => PlaceDescription | undefined
  readonly words: (place: PlaceDescription) => PlaceWords
  /** What each canvas's group says beside its name: the canvas shown, or one switched to first. */
  readonly notes: Pick<WhereChooserWords, 'current' | 'elsewhere'>
  readonly canvases: readonly CanvasSummary[]
  readonly shown: CanvasId
}): WhereChoices {
  const { places, describe, words, notes, canvases, shown } = input
  const canvasOrder = [...canvases].sort((left, right) => Number(right.id === shown) - Number(left.id === shown))
  const groups: PlaceChoiceGroup[] = []
  const numbered: ContentPlace[] = []
  for (const canvas of canvasOrder) {
    const described = places
      .filter(place => place.canvasId === canvas.id)
      .flatMap((place) => {
        const description = describe(place)
        return description === undefined ? [] : [{ place, description }]
      })
    if (described.length === 0) continue
    const note = canvas.id === shown ? notes.current : notes.elsewhere
    const rows = described.map(entry => choiceRow(entry.description, words(entry.description)))
    groups.push({ canvas: { name: canvas.name, color: canvas.color }, note, rows })
    numbered.push(...described.map(entry => entry.place))
  }
  return { groups, places: numbered }
}

function choiceRow(description: PlaceDescription, words: PlaceWords): PlaceChoiceRow {
  return { glyph: iconNamed(description.glyph), name: description.name.tab, where: words.where, state: words.state }
}
