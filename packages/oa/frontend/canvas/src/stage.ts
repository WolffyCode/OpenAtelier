import {
  cardStyle, isMotionReduced, newTab, resizeCard, screenBoxOf, type CardRecord, type ScreenBox,
} from '@openatelier/frontend-card'
import { element, installStyle, projectColorOf, projectColorVar, toast } from '@openatelier/frontend-ui-base'
import { cardActions, type Stage } from './actions.ts'
import { cameraInExtent } from './extent.ts'
import { cameraFitting, nextZoomStep, wheelZoomedCamera, zoomAroundCenter } from './layout/camera.ts'
import { cameraDestination, planFlight } from './layout/camera-flight.ts'
import { placeNear } from './layout/placement.ts'
import { worldPointAt, type Camera, type WorldRect, type Point } from './layout/world.ts'
import { addCard, cardAt, focus, geometry, inMode, patchTab, tabAt } from './model.ts'
import { overlays } from './overlays.ts'
import { stageStyle } from './styles.ts'
import { createViews } from './views.ts'
import type { CanvasCommand, CanvasController, CanvasOptions, CanvasRecord } from './types.ts'
import { bindings } from './links.ts'
import { caret } from './caret.ts'
import { gestures } from './gestures.ts'
import { fileDrops } from './drop.ts'

/** Mount a canvas inside the shell's usable area. Dispose ends subscriptions, never agents. */
export function mountCanvas(root: HTMLElement, options: CanvasOptions): CanvasController {
  const life = new AbortController()
  const { signal } = life
  const removeStyle = installStyle(stageStyle + cardStyle)
  const world = element('div', 'world')
  const dots = element('div','dots')
  const stage = element('div','stage',dots,world)
  const surface = element('div','oa-surface',stage)
  root.append(surface)
  const area = () => ({ width: Math.max(1,stage.clientWidth), height: Math.max(1,stage.clientHeight) })
  let canvas = inMode(options.canvas,area())
  let lockedTips = 0
  function canZoom() {
    if (canvas.mode === 'free') return true
    if (lockedTips++ < 3) toast('这张画布固定 100%')
    return false
  }
  let pointer: Point | undefined
  stage.addEventListener('pointermove', (event) => {
    const box = stage.getBoundingClientRect()
    pointer = { x:event.clientX-box.left, y:event.clientY-box.top }
  }, { signal })
  stage.addEventListener('pointerleave', () => { pointer = undefined }, { signal })
  let frame = 0
  let flight = 0
  let transient: Camera | undefined
  /** An unsaved change shown while the hand still holds a card. It is applied again to every accepted change. */
  let draft: { change(canvas: CanvasRecord): CanvasRecord; from?: CanvasRecord; result?: CanvasRecord } | undefined
  /** Where the stage was at the last draw. The shell takes its bars away before it hands over a maximized card. */
  let place: ScreenBox | undefined
  let resizing: { still?: Point; stop?(): void } | undefined
  let pinch: { zoom: number; until: number } | undefined
  function shown(): CanvasRecord {
    if (!draft) return canvas
    if (draft.from !== canvas || !draft.result) {
      draft.result = draft.change(canvas)
      draft.from = canvas
    }
    return draft.result
  }
  const geo = () => geometry(transient ? { ...shown(), camera: transient } : shown(), area())
  const overlay = overlays(stage,reveal,() => options.minimapFollows?.() ?? false)
  const views = createViews(world,options,{
    closeSelf(id) {
      const match = tabAt(canvas, id)
      if (match) controls.closeSelf(match.card, id)
    },
    action: (id,name,tab) => controls.action(id,name,tab),
    change: (id,patch) => commit(patchTab(canvas,id,patch)),
    open: (id,scene,patch,background) => links.open(id,scene,patch,background),
    invalidate,
    enter: () => enter(),
  })
  const owner: Stage = { element: stage, views, options, current: () => canvas, geo, commit, reveal, enter }
  const drops = fileDrops(owner, signal)
  const links = bindings(owner,signal)
  const controls = cardActions(owner,links.panel,links.linked)
  // Only the gesture that makes the preview reads it. Anything else would save it with its own change.
  const drag = gestures({ ...owner,current:shown },overlay,{ preview, propose, settle },land,links.pick,signal)
  function draw() {
    if (signal.aborted) return
    const canvas = shown()
    const geometry = geo()
    place = screenBoxOf(stage)
    stage.dataset.oaCanvas = canvas.id
    stage.style.setProperty('--oa-canvas-color', projectColorVar(projectColorOf(canvas.color)))
    stage.toggleAttribute('data-oa-maximized',canvas.cards.some(c => c.maximized))
    const { x, y, zoom } = geometry.camera
    const gap = 20 * zoom
    dots.style.cssText = 'inset:0;background-size:' + gap + 'px ' + gap + 'px;background-position:' + (-x*zoom) + 'px ' + (-y*zoom) + 'px'
    views.render(canvas,geometry,resizing?.still)
    overlay.marks(canvas,geometry,area(),views.labels)
    links.render()
    giveCaret()
  }
  const tabRead = () => cardAt(canvas)?.selected
  const hand = caret(signal)
  function giveCaret() {
    const reading = tabRead()
    hand.give(reading, reading ? views.focusOf(reading) : undefined)
  }
  /** The user went to the tab now read. Its content gets the caret as soon as it shows. */
  function enter() {
    hand.ask(tabRead())
    giveCaret()
  }
  function invalidate() {
    if (frame || signal.aborted) return
    frame = requestAnimationFrame(() => { frame = 0; draw() })
  }
  function preview(camera: Camera) {
    transient = camera
    draw()
  }
  function propose(change: (canvas: CanvasRecord) => CanvasRecord) {
    draft = { change }
    draw()
  }
  /**
   * End what is previewed.
   * @param next - what it led to, saved without undoing the preview on the screen first. Without it nothing changes.
   */
  function settle(next?: CanvasRecord) {
    const saved = canvas
    transient = undefined
    draft = undefined
    if (next) commit(next)
    if (canvas === saved) draw()
  }
  function interrupt() {
    if (flight) cancelAnimationFrame(flight)
    flight = 0
    transient = undefined
  }
  /** @returns Whether the camera was still flying. It stays where it is now. */
  function land() {
    const camera = flight ? transient : undefined
    interrupt()
    if (camera) commit({ ...canvas,camera })
    return !!camera
  }
  const maximizedIn = (record: CanvasRecord) => record.cards.find(card => card.maximized)?.id
  function endResize() {
    resizing?.stop?.()
    resizing = undefined
  }
  /** Draw a card that was just maximized or restored, growing or shrinking from where it was. */
  function resize(id: string, isGrowing: boolean) {
    const now = screenBoxOf(stage)
    const shift = place ? { x:place.left-now.left, y:place.top-now.top } : { x:0,y:0 }
    const before = views.frames.get(id)?.frame
    const box = before && screenBoxOf(before)
    const radius = before ? getComputedStyle(before).borderRadius : ''
    endResize()
    if (!box || isMotionReduced(window)) return draw()
    const run: NonNullable<typeof resizing> = { still:isGrowing ? shift : undefined }
    resizing = run
    draw()
    const drawn = views.frames.get(id)
    const motion = drawn && resizeCard(drawn.frame,drawn,{ ...box,left:box.left+shift.x,top:box.top+shift.y,radius })
    const finish = () => {
      if (resizing !== run) return
      resizing = undefined
      draw()
    }
    if (!motion) return finish()
    run.stop = motion.stop
    motion.animation.onfinish = finish
  }
  function sync(next: CanvasRecord) {
    if (signal.aborted || next === canvas) return
    const changed = next.id !== canvas.id
    if (changed || next.mode !== canvas.mode) {
      interrupt()
      drag.cancel()
      drops.close()
      links.close()
      controls.dispose()
      endResize()
      if (changed) views.dispose()
    }
    const full = maximizedIn(canvas)
    const nextFull = maximizedIn(next)
    const resized = full && nextFull ? undefined : full ?? nextFull
    canvas = inMode(next,area())
    if (changed || full === nextFull || !resized) draw()
    else resize(resized,!!nextFull)
    if (canvas !== next) options.change(canvas)
  }
  function commit(next: CanvasRecord) {
    if (signal.aborted || next === canvas) return
    // Only sync accepted changes: a copy can exceed the space available in the full layout.
    options.change(next)
  }
  function move(to: Camera, target?: WorldRect) {
    const g = geo()
    const from = g.camera
    interrupt()
    const camera = cameraInExtent(to,g.extent,g.box)
    if (Math.abs(camera.x-from.x) + Math.abs(camera.y-from.y) < 0.01 && camera.zoom === from.zoom) return
    if (isMotionReduced(window) || drag.isPanning()) {
      commit({ ...canvas, camera })
      return drag.regrip()
    }
    const anchor = target ? { x: target.x + target.w/2, y: target.y + target.h/2 } :
      { x: camera.x + g.box.w/2/camera.zoom, y: camera.y + g.box.h/2/camera.zoom }
    const animation = planFlight({ from, to:camera, anchor, area:area(), toCard: !!target, panOnly:canvas.mode !== 'free' })
    const start = performance.now()
    function step(now: number) {
      const progress = Math.min(1,Math.max(0,(now-start)/animation.durationMs))
      if (progress >= 1) {
        interrupt()
        commit({ ...canvas,camera })
        drag.regrip()
        return
      }
      preview(animation.at(progress))
      drag.regrip()
      flight = requestAnimationFrame(step)
    }
    flight = requestAnimationFrame(step)
  }

  function reveal(id: string, tab?: string, aim = false) {
    const card = cardAt(canvas,id)
    if (!card) return
    commit(focus(canvas,id,tab))
    // Aiming moves the camera only.
    if (!aim) enter()
    if (card.pinned || card.maximized) return
    const g = geo()
    const rect = g.world(card)
    const goal = cameraDestination(g.camera,rect,area(),aim ? 'aim' : 'switch')
    move(goal.to,rect)
  }

  function arrange() {
    const g = geo()
    const placed: WorldRect[] = []
    const cards = canvas.cards.map((card) => {
      if (card.pinned) return card
      const { w,h } = g.world(card)
      const rect = placeNear({ w,h },{ x:g.camera.x+12,y:g.camera.y+12 },placed,g.extent.bounds)
      placed.push(rect)
      return { ...card,...g.store(rect) }
    })
    commit({ ...canvas,cards })
  }
  function zoomTo(zoom: number) {
    if (!canZoom() || !Number.isFinite(zoom) || canvas.cards.some(card => card.maximized)) return
    move(zoomAroundCenter(geo().camera,area(),zoom))
  }
  function command(name: CanvasCommand) {
    const card = cardAt(canvas)
    switch (name) {
      case 'escape':
        if (drag.cancel() || links.close()) return
        if (card?.maximized) controls.action(card.id,'maximize')
        else commit(focus(canvas))
        return
      case 'reopenCard': controls.undo(); return
      case 'newCard': {
        const g = geo()
        commit(addCard(canvas,g,newTab(),undefined,pointer && worldPointAt(g.camera,pointer)))
        return
      }
      case 'minimap': overlay.show(canvas,geo()); return
      case 'arrange': arrange(); return
      case 'zoomIn': case 'zoomOut':
        zoomTo(nextZoomStep(geo().camera.zoom,name === 'zoomIn' ? 1 : -1)); return
      case 'actualSize': zoomTo(1); return
      case 'fitAll': {
        if (card?.maximized || canvas.mode !== 'free') return
        const g = geo()
        const destination = cameraFitting(canvas.cards.filter(c => !c.pinned).map(g.world),area())
        if (destination) move(destination)
        return
      }
      case 'panUp': case 'panRight': case 'panLeft': case 'panDown': {
        if (card?.maximized) return
        if (canvas.mode === 'fixed') { toast('固定一屏不能平移'); return }
        const g = geo()
        const step = 120 / g.camera.zoom
        const x = g.camera.x + (name === 'panRight' ? step : 0) - (name === 'panLeft' ? step : 0)
        const y = g.camera.y + (name === 'panDown' ? step : 0) - (name === 'panUp' ? step : 0)
        move({ x,y,zoom:g.camera.zoom })
        overlay.follow(canvas,g)
        return
      }
      case 'revealFocused': if (card && canvas.mode !== 'fixed') reveal(card.id,undefined,true); return
      case 'newTab': case 'closeCard': case 'closeTab': case 'pin': case 'maximize':
        if (card) controls.action(card.id,name)
        return
      case 'previousTab': case 'nextTab':
        if (card) {
          const index = card.tabs.findIndex(tab => tab.id === card.selected)
          const count = card.tabs.length
          const offset = name === 'nextTab' ? 1 : -1
          controls.action(card.id,'select',card.tabs[(index+count+offset)%count]!.id)
        }
    }
  }
  function wheel(event: WheelEvent) {
    if (!(event.ctrlKey || (event.metaKey && event.shiftKey))) return
    event.preventDefault()
    if (!canZoom() || canvas.cards.some(card => card.maximized)) return
    const camera = geo().camera
    interrupt()
    const rect = stage.getBoundingClientRect()
    const anchor = { x: event.clientX-rect.left, y:event.clientY-rect.top }
    const handZoom = pinch && pinch.until > performance.now() ? pinch.zoom : camera.zoom
    const result = wheelZoomedCamera(camera,event,anchor,handZoom)
    pinch = { zoom: result.handZoom, until:performance.now()+200 }
    commit({ ...canvas,camera:{ ...result.camera } })
    drag.regrip()
  }
  stage.addEventListener('wheel', wheel, { capture:true, passive:false, signal })
  stage.addEventListener('contextmenu', controls.context, { signal })
  const observer = new ResizeObserver(invalidate)
  observer.observe(stage)
  draw()
  enter()
  if (canvas !== options.canvas) options.change(canvas)
  function refreshExtensions() {
    if (signal.aborted) return
    links.close()
    controls.dispose()
    views.clearGrids()
    draw()
  }
  return { sync, refreshExtensions, area, command, reveal, zoomTo, status:views.status, chooseFiles:drops.choose, dispose() {
    if (signal.aborted) return
    life.abort()
    observer.disconnect()
    drag.cancel()
    interrupt()
    endResize()
    cancelAnimationFrame(frame)
    links.close()
    controls.dispose()
    drops.close()
    overlay.dispose()
    views.dispose()
    surface.remove()
    removeStyle()
  } }
}
