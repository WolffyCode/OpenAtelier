import { element, icon, menu, toast } from '@openatelier/frontend-ui-base'
import type { Stage } from './actions.ts'
import type { CanvasRecord } from './types.ts'

/** A card accepts only through the selected tab. A refusal must not fall through to a neighbour. */
export function dropTargets(canvas: CanvasRecord, accepts: (tab: string) => boolean, card?: string) {
  return canvas.cards.filter(item => (!card || item.id === card) && accepts(item.selected))
    .sort((left,right) => right.z - left.z).map(item => item.selected)
}

/** System drops and explicit “添加到对话…” requests share the same single-recipient chooser. */
export function fileDrops(stage: Stage, signal: AbortSignal) {
  const { views, current } = stage
  const host = stage.element
  const label = element('span','fileDropLabel',icon('general/add',14),element('span'))
  let menuClose: (() => void) | undefined
  let active: HTMLElement | undefined
  function receiver(id: string) {
    const view = views.views.get(id)
    if (!view?.shown || view.archived || view.problem || views.labels.get(id)?.status === '不在线') return
    return view.instance?.drop
  }
  function clear() {
    active?.removeAttribute('data-file-drop-target')
    label.remove()
    active = undefined
  }
  function files(event: DragEvent) {
    const transfer = event.dataTransfer
    if (!transfer?.types.includes('Files') || transfer.types.includes('oa:file-drag')) return
    return transfer
  }
  function cardUnder(event: DragEvent) {
    return event.target instanceof Element ? event.target.closest<HTMLElement>('[data-oa-card]') : null
  }
  function deliver(id: string, incoming: File[]) {
    const target = receiver(id)
    if (target) target(incoming)
    else toast('这张卡片当前无法接收文件')
  }
  function choose(incoming: File[], x: number, y: number) {
    if (!incoming.length) return
    const candidates = dropTargets(current(),id => !!receiver(id))
    menuClose?.()
    if (!candidates.length) { toast('没有可以接收文件的对话'); return }
    menuClose = menu({ x,y,items: candidates.map(id => ({
      label: views.labels.get(id)?.title ?? '对话', run: () => deliver(id,incoming),
    })) })
  }
  host.addEventListener('dragover', (event) => {
    const transfer = files(event)
    if (!transfer) return
    event.preventDefault()
    const card = cardUnder(event)
    const id = card?.dataset.oaCard
    const selected = current().cards.find(item => item.id === id)?.selected
    const accepted = !!selected && !!receiver(selected)
    transfer.dropEffect = !card || accepted ? 'copy' : 'none'
    if (active !== card) clear()
    if (!card || !selected || !accepted || active === card) return
    active = card
    card.dataset.fileDropTarget = ''
    label.lastElementChild!.textContent = '添加到「' + views.labels.get(selected)?.title + '」'
    card.append(label)
  },{ capture:true,signal })
  host.addEventListener('dragleave', (event) => {
    if (!(event.relatedTarget instanceof Node && active?.contains(event.relatedTarget))) clear()
  },{ signal })
  host.addEventListener('drop', (event) => {
    clear()
    const transfer = files(event)
    if (!transfer) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.isTrusted) return
    const id = cardUnder(event)?.dataset.oaCard
    const incoming = [...transfer.files]
    if (!id) return choose(incoming,event.clientX,event.clientY)
    const destination = dropTargets(current(),tab => !!receiver(tab),id)[0]
    if (destination) deliver(destination,incoming)
    else toast('这张卡片当前无法接收文件')
  },{ capture:true,signal })
  window.addEventListener('blur',clear,{ signal })
  return { choose, close() { clear(); menuClose?.() } }
}
