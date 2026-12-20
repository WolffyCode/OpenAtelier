/** Native Session drags over the empty canvas. Cards retain their own drop handlers. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Point, WorldRect } from '../layout/world.ts'
import { ValueSource } from './observable.ts'

const SESSION = 'application/x-dsh-session'

/** A canvas's preview and drop listener share one placement decision. */
export class SessionDrops {
  readonly preview = new ValueSource<WorldRect | undefined>(undefined)

  /**
   * @param placement - where a chat card can be created at this point in the canvas viewport.
   * @param open - open the Session at the same point.
   */
  constructor(
    private readonly placement: (point: Point) => WorldRect | undefined,
    private readonly open: (session: OaSessionId, point: Point) => void,
  ) {}

  /**
   * Track drags started inside this window. Only dragstart and drop can read a native payload.
   * @param doc - document hosting the canvas.
   * @returns listener cleanup.
   */
  follow(doc: Document): () => void {
    let session = ''
    const clear = () => { this.preview.set(undefined) }
    const finish = () => {
      clear()
      session = ''
    }
    const start = (event: DragEvent) => {
      finish()
      session = event.dataTransfer?.getData(SESSION) ?? ''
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
    const over = (event: DragEvent) => { this.preview.set(accept(event)?.preview) }
    const drop = (event: DragEvent) => {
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
