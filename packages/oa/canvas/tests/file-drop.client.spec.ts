// @vitest-environment jsdom
/** Files dragged in from the system light only the card they would go into (S9 L6). */
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { FILE_DRAG_TOKEN_TYPE } from '@deepseek-ai/dsh-util-file-drag'
import { FileDrops } from '../src/client/file-drop.ts'
import type { CardId } from '../src/types.ts'

afterEach(() => { document.body.replaceChildren() })

/**
 * A canvas with a chat card (head and content), a card that takes no files, and its empty background.
 * @param outOfReach - the cards whose shown tab's host is not connected.
 */
function canvas(outOfReach: readonly string[] = []) {
  document.body.innerHTML = `<div data-oa-canvas>
    <div data-oa-card="chat"><div data-oa-card-head><span id="title">Chat</span></div><div data-oa-card-body><p id="message">hi</p></div></div>
    <div data-oa-card="code" id="code"><div data-oa-card-head></div><div data-oa-card-body></div></div>
    <button data-oa-canvas-control id="control">zoom</button>
    <div id="blank"></div>
  </div><div id="outside"></div>`
  const onBlankDrop = vi.fn()
  const onRefusedDrop = vi.fn()
  const drops = new FileDrops({
    labelOf: cardId => cardId === 'chat' ? 'Into the input of “Chat”' : undefined,
    isOutOfReach: cardId => outOfReach.includes(cardId),
    onBlankDrop,
    onRefusedDrop,
  })
  const stop = drops.follow(document)
  return { drops, onBlankDrop, onRefusedDrop, stop }
}

/** What the card's own content sees of a drag: the drop handling the canvas sits in front of. */
function contentListener() {
  const seen: string[] = []
  const listen = (event: Event): void => { seen.push(event.type) }
  for (const type of DRAG_TYPES) document.addEventListener(type, listen)
  onTestFinished(() => { for (const type of DRAG_TYPES) document.removeEventListener(type, listen) })
  return seen
}

const DRAG_TYPES = ['dragenter', 'dragover', 'drop'] as const

/** A drag event of the given kind at an element, carrying files from the system (or this application's own drag). */
function drag(type: string, id: string, types: readonly string[] = ['Files'], files: readonly File[] = []) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const transfer = { types, files, dropEffect: 'none' }
  Object.assign(event, { dataTransfer: transfer, clientX: 30, clientY: 40, relatedTarget: null })
  document.getElementById(id)?.dispatchEvent(event)
  return { event, transfer }
}

describe('a file drag over the canvas', () => {
  it('lights a card that takes files, over its head or its content, and nothing else', () => {
    const { drops, stop } = canvas()
    drag('dragover', 'title')
    expect(drops.target.getSnapshot()).toEqual({ cardId: brandString<CardId>('chat'), label: 'Into the input of “Chat”' })
    drag('dragover', 'message')
    expect(drops.target.getSnapshot()?.cardId).toBe('chat')
    drag('dragover', 'blank')
    expect(drops.target.getSnapshot()).toBeUndefined()
    drag('dragover', 'message')
    drag('dragover', 'code')
    expect(drops.target.getSnapshot()).toBeUndefined()
    drag('dragover', 'message')
    drag('dragleave', 'message')
    expect(drops.target.getSnapshot()).toBeUndefined()
    stop()
  })

  it('takes the drag on a head and on the empty canvas, and leaves the content, controls and other places to theirs', () => {
    const { stop } = canvas()
    const onHead = drag('dragover', 'title')
    expect([onHead.event.defaultPrevented, onHead.transfer.dropEffect]).toEqual([true, 'copy'])
    expect(drag('dragover', 'blank').event.defaultPrevented).toBe(true)
    expect(drag('dragover', 'message').event.defaultPrevented).toBe(false)
    expect(drag('dragover', 'control').event.defaultPrevented).toBe(false)
    expect(drag('dragover', 'outside').event.defaultPrevented).toBe(false)
    stop()
  })

  it('ignores this application\'s own drags and anything but files', () => {
    const { drops, stop } = canvas()
    drag('dragover', 'title', ['Files', FILE_DRAG_TOKEN_TYPE])
    expect(drops.target.getSnapshot()).toBeUndefined()
    expect(drag('dragover', 'blank', ['text/plain']).event.defaultPrevented).toBe(false)
    stop()
  })

  it('keeps files let go on the empty canvas and asks where they go, at the pointer', () => {
    const { drops, onBlankDrop, stop } = canvas()
    const file = new File(['one'], 'a.txt')
    drag('dragover', 'title')
    const { event } = drag('drop', 'blank', ['Files'], [file])
    expect(event.defaultPrevented).toBe(true)
    expect(onBlankDrop).toHaveBeenCalledWith([file], { x: 30, y: 40 })
    expect(drops.target.getSnapshot()).toBeUndefined()
    // A drop in a card's content is the content's: the canvas leaves it.
    expect(drag('drop', 'message', ['Files'], [file]).event.defaultPrevented).toBe(false)
    stop()
    expect(drag('drop', 'blank', ['Files'], [file]).event.defaultPrevented).toBe(false)
  })

  it('refuses files on a card whose tab\'s host is out of reach: it does not light, its content never sees them, and letting go says why', () => {
    const { drops, onRefusedDrop, stop } = canvas(['chat'])
    const seen = contentListener()
    const file = new File(['one'], 'a.txt')
    drag('dragenter', 'message')
    const overContent = drag('dragover', 'message')
    expect(drops.target.getSnapshot()).toBeUndefined()
    // Taken by the canvas, so the browser fires the drop at all and never opens the file itself.
    expect(overContent.event.defaultPrevented).toBe(true)
    drag('dragover', 'title')
    expect(drops.target.getSnapshot()).toBeUndefined()
    const onContent = drag('drop', 'message', ['Files'], [file])
    const onHead = drag('drop', 'title', ['Files'], [file])
    expect([onContent.event.defaultPrevented, onHead.event.defaultPrevented]).toEqual([true, true])
    expect(onRefusedDrop).toHaveBeenCalledTimes(2)
    expect(seen).toEqual([])
    stop()
  })

  it('takes files on the same card again once its host is back', () => {
    const outOfReach = ['chat']
    const { drops, onRefusedDrop, stop } = canvas(outOfReach)
    drag('dragover', 'message')
    expect(drops.target.getSnapshot()).toBeUndefined()
    outOfReach.length = 0
    drag('dragover', 'message')
    expect(drops.target.getSnapshot()?.cardId).toBe('chat')
    expect(drag('drop', 'message', ['Files'], [new File(['one'], 'a.txt')]).event.defaultPrevented).toBe(false)
    expect(onRefusedDrop).not.toHaveBeenCalled()
    stop()
  })
})
