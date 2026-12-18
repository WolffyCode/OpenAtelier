/**
 * Files dragged in from the system (S9 「拖文件进卡」, L6): only the card under the pointer takes them, and it lights
 * while they are over it, with what letting go does at its foot. A card takes them when the kind its shown tab is
 * registered as says so (`filesDropLabel`); the tab's own content takes the drop, so the canvas only lights the card,
 * and hands a drop on the card's head to the middle of that content. A drop on the empty canvas is kept, and the
 * canvas asks where the files go. A card whose shown tab's host is out of reach takes nothing (过目单 141): it does not
 * light, its content never sees the drag, and letting go there says why.
 * @module
 */
import { FILE_DRAG_TOKEN_TYPE } from '@deepseek-ai/dsh-util-file-drag'
import type { CardId } from '../types.ts'
import { ValueSource } from './observable.ts'

/** The card the dragged files would go into, and what letting go does there. */
export interface FileDropTarget {
  readonly cardId: CardId
  readonly label: string
}

/** A point in the window. */
export interface DropPoint {
  readonly x: number
  readonly y: number
}

/** What the drag model needs from the canvas. */
export interface FileDropOptions {
  /**
   * What letting files go on a card does, as its shown tab's kind says it.
   * @returns the line; undefined when the card does not take files.
   */
  readonly labelOf: (cardId: CardId) => string | undefined
  /**
   * Whether the tab a card shows is out of its host's reach, so the card refuses files it would take.
   * @returns true while that host is not connected.
   */
  readonly isOutOfReach: (cardId: CardId) => boolean
  /** Files let go on the empty canvas: ask where they go. */
  readonly onBlankDrop: (files: readonly File[], point: DropPoint) => void
  /** Files let go on a card that refuses them: say why. */
  readonly onRefusedDrop: () => void
}

/** Where a drag is: on a card that takes files (in its content or not), on one that refuses them, on the empty canvas, or elsewhere. */
type DragPlace =
  | { readonly kind: 'card'; readonly card: Element; readonly cardId: CardId; readonly label: string; readonly isInContent: boolean }
  | { readonly kind: 'refused' }
  | { readonly kind: 'blank' }
  | { readonly kind: 'other' }

function sameTarget(left: FileDropTarget | undefined, right: FileDropTarget | undefined): boolean {
  return left?.cardId === right?.cardId && left?.label === right?.label
}

/** Files from the system, not one of this application's own drags (an image dragged out of a message). */
function systemFiles(event: DragEvent): DataTransfer | undefined {
  const transfer = event.dataTransfer
  if (transfer === null || !transfer.types.includes('Files') || transfer.types.includes(FILE_DRAG_TOKEN_TYPE)) return undefined
  return transfer
}

function elementOf(target: EventTarget | null): Element | undefined {
  return target instanceof Element ? target : undefined
}

/**
 * Let files go into a card's content as if they were dropped in its middle, where its own drop handling takes them.
 * @param card - the card element.
 * @param files - the files.
 * @returns whether the card has content to take them.
 */
export function dropIntoContent(card: Element, files: readonly File[]): boolean {
  const body = card.querySelector('[data-oa-card-body]')
  if (body === null) return false
  const box = body.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  const hit = card.ownerDocument.elementFromPoint(x, y)
  const receiver = hit !== null && body.contains(hit) ? hit : body
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  receiver.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: x, clientY: y }))
  return true
}

/** Follows a system file drag over the canvas. */
export class FileDrops {
  /** The card that would take the files now. */
  readonly target = new ValueSource<FileDropTarget | undefined>(undefined, sameTarget)

  /** @param options - what the canvas says about its cards, and what a drop on the empty canvas does. */
  constructor(private readonly options: FileDropOptions) {}

  /**
   * Follow drags in a document; listened to before the contents, so a drop the canvas takes is settled first.
   * @param document - the window's document.
   * @returns the disposer.
   */
  follow(document: Document): () => void {
    const window = document.defaultView
    const onOver = (event: DragEvent): void => {
      const transfer = systemFiles(event)
      if (transfer === undefined) return
      const place = this.placeOf(event.target)
      this.target.set(place.kind === 'card' ? { cardId: place.cardId, label: place.label } : undefined)
      // The content's own drop handling never sees a refused drag, so it does not light; the drop is still let through to
      // the canvas, for letting go there to say why.
      if (place.kind === 'refused') event.stopPropagation()
      // The content takes what falls on it; the canvas takes the head of a card that takes files, a card that refuses
      // them, and the empty canvas.
      const isTakenHere = place.kind === 'blank' || place.kind === 'refused' || (place.kind === 'card' && !place.isInContent)
      if (!isTakenHere) return
      event.preventDefault()
      transfer.dropEffect = 'copy'
    }
    const onLeave = (event: DragEvent): void => {
      if (systemFiles(event) === undefined) return
      if (event.relatedTarget === null) this.target.set(undefined)
    }
    const onDrop = (event: DragEvent): void => {
      const transfer = systemFiles(event)
      if (transfer === undefined) return
      this.target.set(undefined)
      const place = this.placeOf(event.target)
      const files = [...transfer.files]
      if (place.kind === 'blank') {
        event.preventDefault()
        if (files.length > 0) this.options.onBlankDrop(files, { x: event.clientX, y: event.clientY })
        return
      }
      if (place.kind === 'refused') {
        event.preventDefault()
        event.stopPropagation()
        this.options.onRefusedDrop()
        return
      }
      if (place.kind !== 'card' || place.isInContent) return
      // The content's own drop handling sees this one as falling outside it and leaves it.
      event.preventDefault()
      dropIntoContent(place.card, files)
    }
    const clear = (): void => { this.target.set(undefined) }
    document.addEventListener('dragenter', onOver, true)
    document.addEventListener('dragover', onOver, true)
    document.addEventListener('dragleave', onLeave, true)
    document.addEventListener('drop', onDrop, true)
    window?.addEventListener('dragend', clear)
    window?.addEventListener('blur', clear)
    return () => {
      document.removeEventListener('dragenter', onOver, true)
      document.removeEventListener('dragover', onOver, true)
      document.removeEventListener('dragleave', onLeave, true)
      document.removeEventListener('drop', onDrop, true)
      window?.removeEventListener('dragend', clear)
      window?.removeEventListener('blur', clear)
    }
  }

  private placeOf(target: EventTarget | null): DragPlace {
    const element = elementOf(target)
    const card = element?.closest<HTMLElement>('[data-oa-card]')
    if (card === null || card === undefined) {
      const isOnCanvas = element?.closest('[data-oa-canvas]') !== null && element?.closest('[data-oa-canvas-control]') === null
      return element !== undefined && isOnCanvas ? { kind: 'blank' } : { kind: 'other' }
    }
    const cardId = card.dataset.oaCard as CardId
    const label = this.options.labelOf(cardId)
    if (label === undefined) return { kind: 'other' }
    if (this.options.isOutOfReach(cardId)) return { kind: 'refused' }
    const isInContent = element?.closest('[data-oa-card-body]') !== null
    return { kind: 'card', card, cardId, label, isInContent }
  }
}
