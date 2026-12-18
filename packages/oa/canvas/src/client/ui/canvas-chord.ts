/**
 * The canvas's own modifiers, ⇧⌘ (owner 2026-12-18, 画布交互规格 1): a left drag holding them pans the canvas and a
 * wheel holding them zooms it, wherever the pointer is. ⌘ alone is the card's again (a ⌘ click on a link, a free move
 * without snapping, a ⌘ wheel scrolling the content). The stage and the card frame both ask here, so a press is either
 * the pan's or the card's, never both.
 * @module
 */

/** The modifier state of a pointer, wheel or key event. */
export interface ChordKeys {
  readonly shiftKey: boolean
  readonly metaKey: boolean
}

/**
 * Whether the event holds the canvas chord ⇧⌘.
 * @param event - a pointer, wheel or key event.
 * @returns true while both ⇧ and ⌘ are down.
 */
export function holdsCanvasChord(event: ChordKeys): boolean {
  return event.shiftKey && event.metaKey
}

/**
 * Whether letting this key go ends the chord.
 * @param event - a `keyup`.
 * @returns true for ⇧ or ⌘.
 */
export function endsCanvasChord(event: { readonly key: string }): boolean {
  return event.key === 'Shift' || event.key === 'Meta'
}
