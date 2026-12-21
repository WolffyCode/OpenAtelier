/**
 * Which card a file goes to: the cards with files on the canvas shown, the one used last first. A card is used when any
 * of its tabs has the focus. A card not used since the window opened ranks by its place in the stack, which the canvas
 * keeps across restarts.
 * @module
 */
import type { CanvasService, CardId, CardSummary, ComponentId, ComponentSummary } from '@openatelier/canvas/client/contract'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { EDITOR_KIND } from '../contract.ts'

/** What the ranking reads of the canvas. */
export type CanvasOfFileCards = Pick<CanvasService, 'cards' | 'components' | 'focused'>

/** The cards with files, by use. */
export class FileCards {
  private readonly lastUse = new Map<CardId, number>()
  private readonly uses = new ValueSource(0)
  private readonly stop: () => void
  /** Changes with each use of a card. */
  readonly changes: HostObservable<number> = this.uses

  /** @param canvas - the canvas's cards, tabs and focus. */
  constructor(private readonly canvas: CanvasOfFileCards) {
    const note = (): void => { this.noteUse() }
    this.stop = canvas.focused.subscribe(note)
    note()
  }

  /**
   * The card with files used last.
   * @returns the card; undefined while no open card of the canvas shown has a file.
   */
  latest(): CardSummary | undefined {
    const withFiles = new Set(this.openFiles().map(tab => tab.cardId))
    const cards = this.canvas.cards.getSnapshot().filter(card => card.status === 'open' && withFiles.has(card.id))
    return cards.sort((left, right) => this.useOf(right) - this.useOf(left) || right.z - left.z)[0]
  }

  /**
   * The file in front in the card with files used last.
   * @returns the tab: the one the card shows, or its first file while it shows something else.
   */
  current(): ComponentId | undefined {
    const card = this.latest()
    if (card === undefined) return undefined
    const files = this.openFiles().filter(tab => tab.cardId === card.id)
    return (files.find(tab => tab.id === card.selected) ?? files[0])?.id
  }

  /** @returns the open file tabs of the canvas shown. */
  openFiles(): readonly ComponentSummary[] {
    return this.canvas.components.getSnapshot().filter(tab => tab.kind === EDITOR_KIND && tab.status === 'open')
  }

  /** Stop following the focus. */
  dispose(): void {
    this.stop()
  }

  private noteUse(): void {
    const cardId = this.canvas.focused.getSnapshot()?.cardId
    if (cardId === undefined) return
    const use = this.uses.getSnapshot() + 1
    this.lastUse.set(cardId, use)
    this.uses.set(use)
  }

  private useOf(card: CardSummary): number {
    return this.lastUse.get(card.id) ?? 0
  }
}
