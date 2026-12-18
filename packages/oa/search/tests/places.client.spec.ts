/** The「已经开着」chooser's words for a place the canvas describes (S12 5.1): name, where the card is, its state. */
import { expect, it } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PlaceDescription } from '@openatelier/canvas/client/contract'
import { placeDescriber } from '../src/client/places.ts'
import { wordsOfPlace } from '../../canvas/src/client/place-words.ts'

const t = ((key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${JSON.stringify(values)}`) as never

const PLACES: Record<string, PlaceDescription> = {
  a1: { glyph: 'g-chat', name: { tab: '修登录被踢出' }, side: 'left', sideOfTabs: { index: 1, count: 1 }, state: 'seen' },
  b2: {
    glyph: 'g-chat', name: { tab: '修登录被踢出', card: 'session.ts' }, side: 'top-right', sideOfTabs: { index: 2, count: 2 },
    state: 'summarized',
  },
  b1: { glyph: 'nowhere/icon' as never, name: { tab: 'session.ts' }, side: 'top-right', sideOfTabs: { index: 1, count: 2 }, state: 'seen' },
}

function describerWith(options: { readonly unsaved?: string } = {}) {
  const asked: unknown[] = []
  const ctx = {
    canvas: {
      currentCanvas: createSnapshotStore('canvas-1'),
      describePlace: (place: { readonly componentId: string }) => {
        asked.push(place)
        return PLACES[place.componentId]
      },
      unfinishedOf: (id: string) => id === options.unsaved ? { kind: 'unsaved' } : undefined,
      // The canvas says the place, here in the same keys-for-words copy.
      placeWords: (place: PlaceDescription) => wordsOfPlace(place, t),
    },
  }
  return { describe: placeDescriber(ctx as never, t), asked }
}

it('asks the canvas about the place on the canvas shown, and writes a card of one tab by the tab and its side', () => {
  const { describe, asked } = describerWith()
  expect(describe({ cardId: 'a', componentId: 'a1' } as never)).toEqual({
    glyph: 'g-chat', name: '修登录被踢出', where: 'place.side.left', state: 'place.seen',
  })
  expect(asked).toEqual([{ canvasId: 'canvas-1', cardId: 'a', componentId: 'a1' }])
})

it('writes a tab of a card of several by the card and the tab, which tab it is, and how the card is drawn', () => {
  expect(describerWith().describe({ cardId: 'b', componentId: 'b2' } as never)).toEqual({
    glyph: 'g-chat',
    name: 'place.inCard {"card":"session.ts","tab":"修登录被踢出"}',
    where: 'place.where {"side":"place.side.topRight","n":2}',
    state: 'place.summarized',
  })
})

it('says the tab is not saved over how it is drawn, and draws a glyph outside the icon table as the warning', () => {
  expect(describerWith({ unsaved: 'b1' }).describe({ cardId: 'b', componentId: 'b1' } as never)).toMatchObject({
    glyph: 'status/warning', name: 'session.ts', state: 'place.unsaved',
  })
})
