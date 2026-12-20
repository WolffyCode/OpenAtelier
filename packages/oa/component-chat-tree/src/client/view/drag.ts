/** Native gestures stay local to one tree. Only a transferable Session ID leaves the list. */
import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { Command, Drag, TreeKey, TreeModel } from '@openatelier/chat-tree-model'
import css from './tree.module.css'

type Edge = 'before' | 'after'
type Reorder = Extract<Command, { type: 'reorder' }>
type Target = { key: TreeKey; edge: Edge }
type DragModel = Pick<TreeModel, 'drag' | 'dispatch'> & {
  reorderAt(source: TreeKey, target: TreeKey, edge: Edge): Reorder | undefined
}

// As in the canvas menu, scroll progressively in the last 24px of the viewport.
const EDGE_PX = 24
const MAX_STEP_PX = 12

function directory(event: DragEvent): string | undefined {
  const bridge = (globalThis as { __DSH_HOST_PATHS__?: { pathFor(file: File): string } }).__DSH_HOST_PATHS__
  const items = event.dataTransfer.items
  if (!bridge || items.length !== 1 || items[0]?.kind !== 'file') return undefined
  const item = items[0]
  const entry = item.webkitGetAsEntry()
  if (entry && !entry.isDirectory) return undefined
  if (event.type !== 'drop') {
    // Protected drag data may hide both the entry and file until drop.
    if (!entry && item.type !== '') return undefined
    return ''
  }
  const file = item.getAsFile()
  if (!entry?.isDirectory || !file) return undefined
  return bridge.pathFor(file) || undefined
}

function setGhost(event: DragEvent) {
  const row = event.currentTarget
  const ghost = row.ownerDocument.createElement('div')
  ghost.className = css.dragGhost
  const icon = row.querySelector('.' + css.icon + ' svg')
  if (icon) ghost.append(icon.cloneNode(true))
  ghost.append(row.querySelector('.' + css.title)?.textContent ?? '')
  row.append(ghost)
  event.dataTransfer.setDragImage(ghost, 0, ghost.offsetHeight / 2)
  requestAnimationFrame(() => { ghost.remove() })
}

/**
 * @param model - authoritative drag permissions and reorder targets.
 * @param scroller - the list viewport.
 * @param dismiss - close a row detail before a drag.
 * @returns the current source, preview and row bindings.
 */
export function useTreeDrag(model: DragModel, scroller: HTMLElement, dismiss: () => void) {
  const source = useRef<Drag | undefined>(undefined)
  const [active, setActive] = useState<TreeKey>()
  const [target, setTarget] = useState<Target>()
  const [folder, setFolder] = useState(false)
  const frame = useRef<number | undefined>(undefined)
  function leave() {
    setTarget(undefined)
    setFolder(false)
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    frame.current = undefined
  }
  function end() {
    leave()
    source.current = undefined
    setActive(undefined)
  }
  useEffect(() => {
    const doc = scroller.ownerDocument
    const cancel = (event: MouseEvent) => { if (!event.buttons && source.current) end() }
    doc.addEventListener('dragend', end)
    doc.addEventListener('drop', end)
    doc.addEventListener('mousemove', cancel)
    return () => {
      doc.removeEventListener('dragend', end)
      doc.removeEventListener('drop', end)
      doc.removeEventListener('mousemove', cancel)
      end()
    }
  }, [scroller, model])

  function scroll(y: number) {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    const box = scroller.getBoundingClientRect()
    const scale = box.height / scroller.offsetHeight
    const top = (y - box.top) / scale
    const bottom = (box.bottom - y) / scale
    const depth = EDGE_PX - Math.min(top, bottom)
    if (depth <= 0) return
    const delta = Math.ceil(MAX_STEP_PX * Math.min(1, depth / EDGE_PX)) * (top < bottom ? -1 : 1)
    const move = () => {
      const previous = scroller.scrollTop
      scroller.scrollTop += delta
      if (scroller.scrollTop !== previous) frame.current = requestAnimationFrame(move)
    }
    frame.current = requestAnimationFrame(move)
  }

  function at(event: DragEvent, key: TreeKey, projects: boolean) {
    const drag = source.current
    const drop = event.type === 'drop'
    if (!drag) {
      const path = projects ? directory(event) : undefined
      setFolder(path !== undefined && !drop)
      if (path === undefined) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      if (drop && path) void model.dispatch({ type: 'directory', path })
      return
    }
    if (!drag.reorderGroup) return
    if (!drop) scroll(event.clientY)
    const box = event.currentTarget.getBoundingClientRect()
    const edge = event.clientY < box.top + box.height / 2 ? 'before' : 'after'
    const command = model.reorderAt(drag.key, key, edge)
    if (!command) {
      setTarget(undefined)
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (drop) {
      end()
      void model.dispatch(command)
    } else {
      setTarget(old => old?.key === key && old.edge === edge ? old : { key, edge })
    }
  }

  function bind(key: TreeKey, projects: boolean) {
    return {
      draggable: model.drag(key) !== undefined,
      'data-dragging': active === key ? '' : undefined,
      'data-drop-edge': target?.key === key ? target.edge : undefined,
      onDragStart(event: DragEvent) {
        const drag = model.drag(key)
        if (!drag) {
          event.preventDefault()
          return
        }
        dismiss()
        source.current = drag
        setActive(key)
        const transfer = drag.transfer
        if (transfer) {
          event.dataTransfer.setData(transfer.mime, transfer.value)
          event.dataTransfer.effectAllowed = drag.reorderGroup ? 'copyMove' : 'copy'
        } else event.dataTransfer.effectAllowed = 'move'
        setGhost(event)
      },
      onDragOver: (event: DragEvent) => { at(event, key, projects) },
      onDrop: (event: DragEvent) => { at(event, key, projects) },
      onDragLeave: (event: DragEvent) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) leave()
      },
    }
  }
  return { bind, folder }
}
