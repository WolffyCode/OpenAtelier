/**
 * Native Session drags over the canvas: on the empty canvas a Session opens in a new card, on a card of conversations in
 * that card. The message input of a card takes the drop first, as a reference.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Point, WorldRect } from '../layout/world.ts'
import type { CardId } from '../types.ts'
import { ValueSource } from './observable.ts'

const SESSION = 'application/x-dsh-session'
/** The message input of a card, which takes a Session as a reference. */
const INPUT = '[data-session-drop-instance]'

/** What a Session drag does with the cards. */
export interface SessionCards {
  /**
   * Light the card a Session is over, and say what letting go there does.
   * @param drag - the Session, the card it came from and the card it is over; undefined lights none.
   * @returns whether the card takes it.
   */
  over(drag: SessionOverCard | undefined): boolean
  /** Open a Session in the card it was let go on. */
  drop(drag: SessionOverCard): void
}

/** A Session dragged out of one card over another. */
export interface SessionOverCard {
  readonly session: OaSessionId
  readonly from: CardId
  readonly over: CardId
}

function cardOf(target: EventTarget | null): CardId | undefined {
  const id = target instanceof Element ? target.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard : undefined
  return id === undefined ? undefined : brandString<CardId>(id)
}

/** A canvas's preview and drop listener share one placement decision. */
export class SessionDrops {
  readonly preview = new ValueSource<WorldRect | undefined>(undefined)

  /**
   * @param placement - where a chat card can be created at this point in the canvas viewport.
   * @param open - open the Session at the same point.
   * @param cards - the cards that take a Session.
   */
  constructor(
    private readonly placement: (point: Point) => WorldRect | undefined,
    private readonly open: (session: OaSessionId, point: Point) => void,
    private readonly cards: SessionCards,
  ) {}

  /**
   * Track drags started inside this window. Only dragstart and drop can read a native payload.
   * @param doc - document hosting the canvas.
   * @returns listener cleanup.
   */
  follow(doc: Document): () => void {
    let session = ''
    let from: CardId | undefined
    const clear = () => {
      this.preview.set(undefined)
      this.cards.over(undefined)
    }
    const finish = () => {
      clear()
      session = ''
    }
    const start = (event: DragEvent) => {
      finish()
      session = event.dataTransfer?.getData(SESSION) ?? ''
      from = cardOf(event.target)
    }
    const overCard = (event: DragEvent): SessionOverCard | undefined => {
      if (!session || from === undefined || !event.dataTransfer?.types.includes(SESSION)) return undefined
      const over = cardOf(event.target)
      const isInInput = event.target instanceof Element && event.target.closest(INPUT) !== null
      if (over === undefined || over === from || isInInput) return undefined
      return { session: brandString<OaSessionId>(session), from, over }
    }
    const accept = (event: DragEvent) => {
      const transfer = event.dataTransfer
      if (!session || !transfer?.types.includes(SESSION)) return
      const target = event.target
      if (!(target instanceof Element) || target.closest('[data-oa-card], [data-oa-canvas-control]')) return
      const canvas = target.closest('[data-oa-canvas]')
      if (!canvas) return
      const bounds = canvas.getBoundingClientRect()
      const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
      const preview = this.placement(point)
      if (!preview) return
      event.preventDefault()
      transfer.dropEffect = 'copy'
      return { point, preview }
    }
    const over = (event: DragEvent) => {
      this.preview.set(accept(event)?.preview)
      const isTaken = this.cards.over(overCard(event))
      if (!isTaken || event.dataTransfer === null) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
    const drop = (event: DragEvent) => {
      const onCard = overCard(event)
      if (onCard !== undefined && this.cards.over(onCard)) {
        event.preventDefault()
        finish()
        this.cards.drop(onCard)
        return
      }
      const accepted = accept(event)
      const id = session
      finish()
      if (accepted && event.dataTransfer?.getData(SESSION) === id) this.open(brandString<OaSessionId>(id), accepted.point)
    }
    const leave = (event: DragEvent) => { if (event.relatedTarget === null) clear() }
    const controller = new AbortController()
    const { signal } = controller
    doc.addEventListener('dragstart', start, { signal })
    doc.addEventListener('dragenter', over, { capture: true, signal })
    doc.addEventListener('dragover', over, { capture: true, signal })
    doc.addEventListener('dragleave', leave, { capture: true, signal })
    doc.addEventListener('drop', drop, { capture: true, signal })
    doc.addEventListener('dragend', finish, { capture: true, signal })
    doc.defaultView?.addEventListener('blur', finish, { signal })
    return () => {
      finish()
      controller.abort()
    }
  }
}
