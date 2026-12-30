import type { ImageReference } from '@openatelier/frontend-plugin-kernel'
import { element } from '../../elements.ts'
import { icon } from '../../icons.ts'
import { thumbnail } from '../../composer/attachments/preview.ts'
import { linkTarget } from './links.ts'
import type { RowContext } from './types.ts'

/** Twice the largest size on the page, for sharp displays. */
const replySize = 1280
/** Told by a picture that has just taken its room, so that the view can keep its place. */
export const pictureShown = 'oa-picture-shown'

/** How far outside the view a picture is kept, so that slow scrolling meets no empty ones. */
const nearView = '400px'

/** Its pixels go, which can be megabytes, and its room stays. */
function empty(node: HTMLElement) {
  const canvas = node.querySelector('canvas')
  if (!canvas) return
  const { clientWidth, clientHeight } = canvas
  canvas.style.width = clientWidth + 'px'
  canvas.style.height = clientHeight + 'px'
  canvas.width = 0
  canvas.height = 0
}

const connected = 'oa-picture-connected'
/** What the connection broke off is read now. */
export function readBrokenPictures(root: ParentNode) {
  for (const node of root.querySelectorAll('.detail-image, .sent-picture')) node.dispatchEvent(new Event(connected))
}

/** A conversation can hold hundreds. Only those in or near view are read and held. */
function shown(node: HTMLElement, context: RowContext, ref: ImageReference, name: string, limit?: number) {
  /** While it is being read. Later the large image can be open, which does not end with the small one. */
  let reading: AbortController | undefined
  let isAsked = false
  let isBroken = false
  /** The connection came back while this was being read, perhaps still through the old one. */
  let isConnectedAgain = false
  let isGone = false

  async function read() {
    const { actions } = context
    if (!actions || isGone) return
    const { signal } = reading = new AbortController()
    isAsked = true
    isBroken = false
    isConnectedAgain = false
    const result = await thumbnail(actions, ref, name, node, signal, limit)
    if (result === 'canceled') return
    reading = undefined
    node.dispatchEvent(new Event(pictureShown, { bubbles: true }))
    isGone = result === 'gone'
    if (result !== 'disconnected') return
    if (isConnectedAgain) return read()
    isBroken = true
  }
  function leave() {
    reading?.abort()
    reading = undefined
    isAsked = false
    isBroken = false
    empty(node)
  }
  new IntersectionObserver((entries) => {
    if (!entries.at(-1)!.isIntersecting) leave()
    else if (!isAsked) void read()
  }, { scrollMargin: nearView }).observe(node)
  // One that was near all the time has its next chance as it comes into view.
  new IntersectionObserver((entries) => {
    if (entries.at(-1)!.isIntersecting && isBroken) void read()
  }).observe(node)
  node.addEventListener(connected, () => {
    if (isBroken) void read()
    else isConnectedAgain = true
  })
  return node
}

/** An image in a reply. One on the web is not fetched, and stays the text it is described with. */
export function replyPicture(source: string, description: string, context: RowContext | undefined, row: string | undefined) {
  const target = linkTarget(source)
  if (!context?.actions || !row || !target || !('path' in target)) return
  const node = element('span', 'detail-image', description || '图片')
  node.dataset.source = '![' + description + '](' + source + ')'
  return shown(node, context, { row, src: source }, description || '图片', replySize)
}

/** An image of a sent message. Its row says which conversation and message it belongs to. */
export function sentPicture(id: string, name: string, context: RowContext, row: string) {
  const node = element('span', 'sent-picture', icon('file-text', 13), name)
  return context.actions ? shown(node, context, { row, attachmentId: id }, name) : node
}
