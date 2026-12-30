export const settling = 500
const readableLines = 3
/** Matches the tallest notice in the styles. */
const noticeHeight = 44

/**
 * Lay the request beside the input box, or over it when the card is too small for both.
 *
 * This is decided for a request and a size of the card, and stands until either changes. What comes and goes in between, such
 * as a draft, a notice or a refusal, has to do with the room it was given. It must not take the input box from someone typing.
 *
 * The focus only ever leaves the input box here.
 */
export function requestLayout(host: HTMLElement, editor: HTMLElement, input: HTMLTextAreaElement,
  feedback: HTMLElement, list: HTMLElement) {
  let judged = ''
  let frame = 0
  let release: ReturnType<typeof setTimeout> | undefined
  const shadow = host.shadowRoot!

  function focusFrame(node = feedback) {
    node.focus({ preventScroll: true })
    // The caret stays behind in the field, where dictation and input methods would still find it.
    document.getSelection()?.removeAllRanges()
  }

  function focusCard() {
    focusFrame(list.childElementCount === 1 ? list.firstElementChild as HTMLElement : feedback)
  }

  /** The second click of a pair aimed at the request would land on the button that appears in its place. */
  function settle(on: boolean) {
    clearTimeout(release)
    editor.style.pointerEvents = on ? 'none' : ''
    if (on) release = setTimeout(() => settle(false), settling)
  }

  function place(covers: boolean) {
    feedback.classList.toggle('covered', covers)
    if (covers === editor.inert) return
    const isTyping = editor.contains(shadow.activeElement)
    editor.inert = covers
    settle(!covers)
    if (covers && isTyping) focusCard()
  }

  /** offsetHeight and computed lengths share their unit even on a zoomed canvas. */
  function required(body: HTMLElement) {
    const box = getComputedStyle(body.parentElement!)
    const frame = parseFloat(box.marginTop) + parseFloat(box.marginBottom) +
      parseFloat(box.borderTopWidth) + parseFloat(box.borderBottomWidth)
    const line = parseFloat(getComputedStyle(body).lineHeight)
    const text = Math.min(readableLines * line, body.scrollHeight)
    const header = body.previousElementSibling as HTMLElement
    const footer = body.nextElementSibling as HTMLElement
    if (box.display === 'grid') {
      const side = body.classList.contains('raw-question') ? header : footer
      const above = side === header ? 0 : header.offsetHeight
      const row = Math.max(text, side.offsetHeight)
      return { height: frame + above + row, spare: Math.max(0, row - Math.max(line, side.offsetHeight)) }
    }
    return { height: frame + header.offsetHeight + text + footer.offsetHeight, spare: Math.max(0, text - line) }
  }

  function fit() {
    cancelAnimationFrame(frame)
    const bodies = list.querySelectorAll<HTMLElement>('.request-body')
    if (!bodies.length || (bodies.length === 1 && bodies[0]!.hidden)) {
      editor.style.removeProperty('--input-room')
      feedback.style.removeProperty('--notice-room')
      return place(false)
    }
    judged = host.clientWidth + 'x' + host.clientHeight
    // Hidden. It gets a size when it is shown.
    if (!host.clientHeight) return
    if (list.querySelector('.plan-expanded')) return place(true)
    // Covering changes the request's own layout. Compare it as it would lie beside the box.
    const card = list.childElementCount === 1 ? list.firstElementChild as HTMLElement : list
    const scroll = card.scrollTop
    feedback.classList.remove('covered')
    const style = getComputedStyle(input)
    const line = parseFloat(style.lineHeight) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    const group = getComputedStyle(list)
    let height = bodies.length > 1 ? (bodies.length - 1) * parseFloat(group.rowGap) +
      parseFloat(group.paddingTop) + parseFloat(group.paddingBottom) : 0
    let spare = 0
    for (const body of bodies) {
      const size = required(body)
      height += size.height
      spare += size.spare
    }
    const room = host.clientHeight - height - (editor.offsetHeight - input.offsetHeight)
    // One line of the request's text and one of the draft stay, whatever a notice takes.
    editor.style.setProperty('--input-room', Math.max(room - noticeHeight, line) + 'px')
    feedback.style.setProperty('--notice-room', Math.max(room - line, 0) + spare + 'px')
    place(room < line)
    card.scrollTop = scroll
  }

  return {
    fit,
    // A replacement can arrive just before the old request is withdrawn in the same frame.
    changed() {
      cancelAnimationFrame(frame)
      if (list.childElementCount > 1) frame = requestAnimationFrame(fit)
      else fit()
    },
    /** Showing a card again at the same size decides nothing anew. */
    resized() { if (host.clientHeight && judged !== host.clientWidth + 'x' + host.clientHeight) fit() },
    focusCard, focusFrame,
    dispose() { cancelAnimationFrame(frame); clearTimeout(release) },
  }
}
