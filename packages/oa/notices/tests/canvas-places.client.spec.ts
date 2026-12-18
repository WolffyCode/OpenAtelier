/** Where a Session is open, as the notices read it from the canvas (审查 4.2: one source per Session, not one per read). */
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ContentPlace, SceneRequest } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { canvasPlaces } from '../src/client/canvas-places.ts'
import { CANVAS_A, placeOn } from './support/notice-fixtures.client.ts'

/** A canvas whose places a test sets, counting the sources asked for and the listeners on them. */
function countingCanvas() {
  const places = new ValueSource<readonly ContentPlace[]>([placeOn(CANVAS_A, 'card')])
  let listeners = 0
  const placesOf = vi.fn((_request: SceneRequest): HostObservable<readonly ContentPlace[]> => ({
    getSnapshot: () => places.getSnapshot(),
    subscribe: (listener) => {
      listeners += 1
      const release = places.subscribe(listener)
      return () => {
        listeners -= 1
        release()
      }
    },
  }))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('canvas', {
    placesOf, components: new ValueSource([]), view: { seen: new ValueSource(new Set()) }, currentCanvas: new ValueSource(CANVAS_A),
  } as never)
  ctx.provide('canvases', { list: new ValueSource([]) } as never)
  return { places: canvasPlaces(ctx), placesOf, moved: places, listeners: () => listeners }
}

it('reads a Session’s places from one source held while the notices name it, and lets it go when they stop', () => {
  const { places, placesOf, moved, listeners } = countingCanvas()
  for (let read = 0; read < 3; read += 1) places.sessionPlaces('s')
  expect(placesOf).toHaveBeenCalledTimes(1)
  expect(listeners()).toBe(1)
  const there = placeOn(CANVAS_A, 'other')
  moved.set([there])
  expect(places.sessionPlaces('s')).toEqual([there])
  places.retainSessions(new Set(['s']))
  expect(listeners()).toBe(1)
  places.retainSessions(new Set())
  expect(listeners()).toBe(0)
  places.sessionPlaces('s')
  expect(placesOf).toHaveBeenCalledTimes(2)
})
