/** How the「已经开着」chooser says a place (S12 5.1): glyph,「卡名 卡 · 页签名」, where the card is, and its state. */
import { expect, it } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { placeDescriber } from '../src/client/places.ts'

const t = ((key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${JSON.stringify(values)}`) as never

const component = (id: string, cardId: string, kind: string, title: string) => ({ id, cardId, kind, title })

function describerWith(options: { readonly unsaved?: string; readonly onScreen?: boolean } = {}) {
  const ctx = {
    canvas: {
      components: createSnapshotStore([
        component('a1', 'a', 'chat', 'Chat'), component('b1', 'b', 'note', 'Note'), component('b2', 'b', 'chat', 'Chat'),
      ]),
      cards: createSnapshotStore([{ id: 'a', componentIds: ['a1'] }, { id: 'b', componentIds: ['b1', 'b2'] }]),
      titleOf: (id: string) => createSnapshotStore({ a1: '修登录被踢出', b1: 'session.ts', b2: '修登录被踢出' }[id] ?? ''),
      cardNameOf: (id: string) => ({ a: { name: '修登录被踢出', namedBy: 'a1' }, b: { name: 'session.ts 等 2 个', namedBy: 'b1' } })[id],
      sightOf: (id: string) => id === 'a' ? { side: 'left', isOnScreen: true } : { side: 'top-right', isOnScreen: options.onScreen ?? false },
      unfinishedOf: (id: string) => id === options.unsaved ? { kind: 'unsaved', detail: '' } : undefined,
      kindOf: (kind: string) => ({ chat: { glyph: 'g-chat' }, note: { glyph: 'nowhere/icon' } })[kind],
    },
  }
  return placeDescriber(ctx as never, t)
}

it('names a card of one tab by the tab and says where it is and that it is in sight', () => {
  expect(describerWith()({ cardId: 'a', componentId: 'a1' } as never)).toEqual({
    glyph: 'g-chat', name: '修登录被踢出', where: 'place.side.left', state: 'place.seen',
  })
})

it('names a tab of a card of several by the card and the tab, and says which tab it is', () => {
  expect(describerWith()({ cardId: 'b', componentId: 'b2' } as never)).toEqual({
    glyph: 'g-chat',
    name: 'place.inCard {"card":"session.ts","tab":"修登录被踢出"}',
    where: 'place.where {"side":"place.side.topRight","n":2}',
    state: 'place.offScreen',
  })
})

it('says the tab is not saved before where it is, and draws a glyph outside the icon table as the warning', () => {
  expect(describerWith({ unsaved: 'b1', onScreen: true })({ cardId: 'b', componentId: 'b1' } as never)).toMatchObject({
    glyph: 'status/warning', name: 'session.ts', state: 'place.unsaved',
  })
})
