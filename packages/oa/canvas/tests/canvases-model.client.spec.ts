import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { PROJECT_COLOR_NAMES } from '@openatelier/ui-brand/client/palette'
import { CanvasesModel } from '../src/client/canvases-model.ts'
import type { CanvasId, CanvasRecord, CardId, CardRecord } from '../src/types.ts'
import { memoryStorage } from './support/canvas-ui.client.tsx'
import { MEMORY_NOW, memoryCanvas } from './support/memory-canvas.client.ts'

const PURPLE = 'purple'
const BLUE = 'blue'

function canvasOf(name: string, order: number, fields: Partial<CanvasRecord> = {}): CanvasRecord {
  return { id: brandString<CanvasId>(name), name, color: PURPLE, order, status: 'open', ...fields }
}

function cardOn(canvasId: string, id: string, status: CardRecord['status'] = 'open'): CardRecord {
  return { id: brandString<CardId>(id), canvasId: brandString<CanvasId>(canvasId), x: 0, y: 0, w: 100, h: 100, z: 0, status }
}

const home = canvasOf('home', 0, { isDefault: true, name: 'Canvas 1' })

/** A canvas list over an in-memory Host holding these canvases and cards, the first being the default one. */
function listOf(canvases: readonly CanvasRecord[], cards: readonly CardRecord[] = [], storage = memoryStorage()) {
  const memory = memoryCanvas({ snapshot: { canvases, cards, components: [] }, notifyUnsupported: () => {} })
  let next = 0
  const model = new CanvasesModel({
    records: memory.records,
    defaultCanvas: canvases[0]!.id,
    storage,
    newId: () => `new-${String(++next)}`,
    defaultName: n => `Canvas ${String(n)}`,
  })
  return { model, memory, storage }
}

describe('the canvas list (C7)', () => {
  it('lists the open canvases in order with their open cards counted and their modes, the default one marked', () => {
    const a = canvasOf('a', 2, { extent: { mode: 'right', base: { left: 0, top: 46, bottom: 788 } } })
    const gone = canvasOf('gone', 1, { status: 'deleted', deletedAt: 5, deletedIndex: 1 })
    const { model } = listOf([home, a, gone], [cardOn('a', 'c1'), cardOn('a', 'c2'), cardOn('a', 'c3', 'closed'), cardOn('gone', 'c4')])
    expect(model.list.getSnapshot()).toEqual([
      { id: 'home', name: 'Canvas 1', color: PURPLE, isDefault: true, cardCount: 0, mode: 'free' },
      { id: 'a', name: 'a', color: PURPLE, isDefault: false, cardCount: 2, mode: 'right' },
    ])
    expect(model.trash.getSnapshot()).toEqual([{ id: 'gone', name: 'gone', color: PURPLE, cardCount: 1, deletedAt: 5 }])
  })

  it('makes "Canvas n" with the smallest unused n in the next unused color, after the last, and shows it', async () => {
    const third = canvasOf('third', 1, { name: 'Canvas 3', color: BLUE })
    const { model } = listOf([home, third])
    const id = await model.createDefault()
    expect(model.current.getSnapshot()).toBe(id)
    expect(model.list.getSnapshot().at(-1)).toEqual({ id, name: 'Canvas 2', color: 'teal', isDefault: false, cardCount: 0, mode: 'free' })
    await model.createDefault()
    expect(model.list.getSnapshot().at(-1)?.name).toBe('Canvas 4')
  })

  it('reads a color that is not one of the nine, such as the hex of an old record, as purple', () => {
    const { model } = listOf([canvasOf('home', 0, { isDefault: true, name: 'Canvas 1', color: '#3574f0' })])
    expect(model.list.getSnapshot()[0]?.color).toBe(PURPLE)
  })

  it('counts deleted canvases as used, and takes purple again once all nine colors are used', async () => {
    const used = PROJECT_COLOR_NAMES.map((color, index) => canvasOf(`c${String(index)}`, index + 1, { name: `Canvas ${String(index + 2)}`, color }))
    const deleted = { ...used[3]!, status: 'deleted' as const, deletedAt: 1, deletedIndex: 4 }
    const { model } = listOf([home, ...used.slice(0, 3), deleted, ...used.slice(4)])
    await model.createDefault()
    expect(model.list.getSnapshot().at(-1)).toMatchObject({ name: 'Canvas 11', color: PURPLE })
  })

  it('makes a named canvas in a chosen color and shows it', async () => {
    const { model } = listOf([home])
    const id = await model.create({ name: 'Release', color: BLUE })
    expect(model.current.getSnapshot()).toBe(id)
    expect(model.list.getSnapshot().at(-1)).toMatchObject({ id, name: 'Release', color: BLUE })
  })

  it('makes a new canvas with the bars of the one shown, and one shown with the default bars without any (S11 1.4 第 6 条)', async () => {
    const barLayout = {
      top: { start: [], end: [] }, left: { start: ['search'], end: [] }, right: { start: [], end: [] }, bottom: { start: [], end: [] },
    }
    const { model, memory } = listOf([canvasOf('home', 0, { isDefault: true, name: 'Canvas 1', barLayout, barsHidden: true })])
    const copied = await model.create({ name: 'B', color: BLUE })
    expect(memory.records.getSnapshot().canvases.get(copied)).toMatchObject({ barLayout, barsHidden: true })
    const { model: plain, memory: plainMemory } = listOf([home])
    const fresh = await plain.createDefault()
    const record = plainMemory.records.getSnapshot().canvases.get(fresh)
    expect(record && [Object.hasOwn(record, 'barLayout'), Object.hasOwn(record, 'barsHidden')]).toEqual([false, false])
  })

  it('shows the canvas shown before when the Host refuses a new one', async () => {
    const { model, memory } = listOf([home])
    memory.failures.push(new Error('no disk'))
    await expect(model.create({ name: 'x', color: BLUE })).rejects.toThrow('no disk')
    expect(model.current.getSnapshot()).toBe('home')
    expect(model.list.getSnapshot().map(canvas => canvas.id)).toEqual(['home'])
  })

  it('renames and recolors with only what changed, the default canvas too', async () => {
    const { model, memory } = listOf([home])
    await model.rename(home.id, 'Release prep', PURPLE)
    await model.rename(home.id, 'Release prep', BLUE)
    await model.rename(home.id, 'Release prep', BLUE)
    expect(memory.sent).toEqual([
      [{ type: 'canvas-patch', id: 'home', fields: { name: 'Release prep' } }],
      [{ type: 'canvas-patch', id: 'home', fields: { color: BLUE } }],
    ])
    expect(model.list.getSnapshot()[0]).toMatchObject({ name: 'Release prep', color: BLUE, isDefault: true })
  })

  it('never deletes the default canvas', async () => {
    const { model, memory } = listOf([home])
    expect(await model.remove(home.id)).toEqual({ status: 'refused', reason: 'default' })
    expect(memory.sent).toEqual([])
  })

  it('deletes into recently deleted, and a window showing it shows the canvas above, or below when it was first', async () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model } = listOf([home, a, b], [cardOn('b', 'card')])
    model.switchTo(b.id)
    expect(await model.remove(b.id)).toEqual({ status: 'removed' })
    expect(model.current.getSnapshot()).toBe('a')
    expect(model.trash.getSnapshot()).toEqual([{ id: 'b', name: 'b', color: PURPLE, cardCount: 1, deletedAt: MEMORY_NOW }])
    await model.move(home.id, 1)
    expect(model.list.getSnapshot().map(canvas => canvas.id)).toEqual(['a', 'home'])
    await model.remove(a.id)
    expect(model.current.getSnapshot()).toBe('home')
  })

  it('follows a delete another window made of the canvas shown here', () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model, memory } = listOf([home, a, b])
    model.switchTo(a.id)
    memory.externalWrite([{ type: 'delete-canvas', id: a.id }])
    expect(model.current.getSnapshot()).toBe('home')
  })

  it('restores a canvas to its place and shows it', async () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model } = listOf([home, a, b])
    await model.remove(a.id)
    await model.restore(a.id)
    expect(model.current.getSnapshot()).toBe('a')
    expect(model.list.getSnapshot().map(canvas => canvas.id)).toEqual(['home', 'a', 'b'])
    expect(model.trash.getSnapshot()).toEqual([])
  })

  it('moves a canvas to a place in the list, the default one too', async () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model } = listOf([home, a, b])
    await model.move(b.id, 0)
    expect(model.list.getSnapshot().map(canvas => canvas.id)).toEqual(['b', 'home', 'a'])
    await model.move(home.id, 2)
    expect(model.list.getSnapshot().map(canvas => canvas.id)).toEqual(['b', 'a', 'home'])
  })

  it('switches only to an open canvas', () => {
    const gone = canvasOf('gone', 1, { status: 'deleted', deletedAt: 1, deletedIndex: 1 })
    const { model } = listOf([home, canvasOf('a', 2), gone])
    model.switchTo(brandString<CanvasId>('a'))
    expect(model.current.getSnapshot()).toBe('a')
    expect(() => { model.switchTo(gone.id) }).toThrow(/not open/)
  })

  it('starts on the canvas this client showed last, or on the default canvas when that one is deleted or gone', () => {
    const [a, gone] = [canvasOf('a', 1), canvasOf('gone', 2, { status: 'deleted', deletedAt: 1, deletedIndex: 2 })]
    const first = listOf([home, a, gone])
    expect(first.model.current.getSnapshot()).toBe('home')
    first.model.switchTo(a.id)
    expect(listOf([home, a, gone], [], first.storage).model.current.getSnapshot()).toBe('a')
    first.storage.setItem('openatelier.canvas.shown', 'gone')
    expect(listOf([home, a, gone], [], first.storage).model.current.getSnapshot()).toBe('home')
    first.storage.setItem('openatelier.canvas.shown', 'never')
    expect(listOf([home, a, gone], [], first.storage).model.current.getSnapshot()).toBe('home')
  })

  it('opens the menu by ⇧⌘J on the canvas shown, walks it round both ways, and switches only on confirm', async () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model } = listOf([home, a, b])
    model.openSwitcher()
    expect(model.menu.getSnapshot()).toEqual({ page: 'list', selected: 'home' })
    model.openSwitcher()
    model.pickNext()
    expect(model.menu.getSnapshot()?.selected).toBe('b')
    model.pickNext()
    expect(model.menu.getSnapshot()?.selected).toBe('home')
    model.pickPrevious()
    expect(model.menu.getSnapshot()?.selected).toBe('b')
    expect(model.current.getSnapshot()).toBe('home')
    await model.confirmPick()
    expect(model.current.getSnapshot()).toBe('b')
    expect(model.menu.getSnapshot()).toBeUndefined()
    model.openSwitcher()
    model.pickNext()
    model.closeMenu()
    expect(model.current.getSnapshot()).toBe('b')
    expect(model.menu.getSnapshot()).toBeUndefined()
  })

  it('opens and closes the same menu by a click, picks the row pointed at, and goes on by keys on ⇧⌘J', () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model } = listOf([home, a, b])
    model.toggleMenu()
    expect(model.menu.getSnapshot()).toEqual({ page: 'list', selected: 'home' })
    model.pick(b.id)
    expect(model.menu.getSnapshot()?.selected).toBe('b')
    // Only a row of the page shown can be picked.
    model.pick(brandString<CanvasId>('elsewhere'))
    expect(model.menu.getSnapshot()?.selected).toBe('b')
    model.openSwitcher()
    expect(model.menu.getSnapshot()).toEqual({ page: 'list', selected: 'home' })
    model.toggleMenu()
    expect(model.menu.getSnapshot()).toBeUndefined()
  })

  it('turns to the recently deleted canvases, walks them, brings the picked one back and shows it', async () => {
    const gone = canvasOf('gone', 1, { status: 'deleted', deletedAt: 5, deletedIndex: 1 })
    const older = canvasOf('older', 2, { status: 'deleted', deletedAt: 2, deletedIndex: 2 })
    const { model } = listOf([home, gone, older])
    model.toggleMenu()
    model.showTrash()
    expect(model.menu.getSnapshot()).toEqual({ page: 'trash', selected: 'gone' })
    model.pickNext()
    expect(model.menu.getSnapshot()?.selected).toBe('older')
    model.showList()
    expect(model.menu.getSnapshot()).toEqual({ page: 'list', selected: 'home' })
    model.showTrash()
    await model.confirmPick()
    expect(model.menu.getSnapshot()).toBeUndefined()
    expect(model.current.getSnapshot()).toBe('gone')
    expect(model.trash.getSnapshot().map(canvas => canvas.id)).toEqual(['older'])
  })

  it('drags a row of the open list to a gap: past its neighbours it moves, beside itself or after Esc nothing (S13 九)', async () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model } = listOf([home, a, b])
    const ids = () => model.list.getSnapshot().map(canvas => canvas.id)
    model.startDragging(a.id)
    // Nothing opens a drag but the open list.
    expect(model.menuDrag.getSnapshot()).toBeUndefined()
    model.toggleMenu()
    model.startDragging(a.id)
    expect(model.menuDrag.getSnapshot()).toEqual({ canvasId: 'a', gap: 1 })
    model.dragTo(2)
    await model.dropDragged()
    expect(ids()).toEqual(['home', 'a', 'b'])
    model.startDragging(a.id)
    model.dragTo(9)
    expect(model.menuDrag.getSnapshot()?.gap).toBe(3)
    await model.dropDragged()
    expect(ids()).toEqual(['home', 'b', 'a'])
    model.startDragging(a.id)
    model.dragTo(0)
    model.cancelDragging()
    await model.dropDragged()
    expect(ids()).toEqual(['home', 'b', 'a'])
    model.startDragging(home.id)
    model.dragTo(3)
    await model.dropDragged()
    expect(ids()).toEqual(['b', 'a', 'home'])
    // A menu turned to its second page, or shut, takes the drag with it.
    model.startDragging(b.id)
    model.closeMenu()
    expect(model.menuDrag.getSnapshot()).toBeUndefined()
  })

  it('moves the picked canvas one place with ⌥↑ / ⌥↓, not past either end (S13 九)', async () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model } = listOf([home, a, b])
    const ids = () => model.list.getSnapshot().map(canvas => canvas.id)
    model.toggleMenu()
    model.pick(a.id)
    await model.movePicked(-1)
    expect(ids()).toEqual(['a', 'home', 'b'])
    await model.movePicked(-1)
    expect(ids()).toEqual(['a', 'home', 'b'])
    await model.movePicked(1)
    await model.movePicked(1)
    expect(ids()).toEqual(['home', 'b', 'a'])
    expect(model.menu.getSnapshot()?.selected).toBe('a')
  })

  it('names a new canvas in a card: "Canvas n" and the next color, a preview while pointed, made on confirm', async () => {
    const { model } = listOf([home])
    model.toggleMenu()
    model.openCreating()
    expect(model.menu.getSnapshot()).toBeUndefined()
    expect(model.naming.getSnapshot()).toEqual({ mode: 'create', canvasId: undefined, name: 'Canvas 2', color: 'blue', preview: undefined })
    model.previewNamingColor('teal')
    expect(model.naming.getSnapshot()?.preview).toBe('teal')
    model.previewNamingColor(undefined)
    model.chooseNamingColor('rose')
    model.setNamingName('   ')
    await model.confirmNaming()
    // A blank name makes nothing and keeps the card.
    expect(model.list.getSnapshot()).toHaveLength(1)
    model.setNamingName('  Release  ')
    await model.confirmNaming()
    expect(model.naming.getSnapshot()).toBeUndefined()
    expect(model.list.getSnapshot().at(-1)).toMatchObject({ name: 'Release', color: 'rose' })
    expect(model.current.getSnapshot()).toBe(model.list.getSnapshot().at(-1)?.id)
  })

  it('renames and recolors a canvas, the default one too, and Esc changes nothing', async () => {
    const { model } = listOf([home])
    model.openRenaming(home.id)
    expect(model.naming.getSnapshot()).toEqual({ mode: 'rename', canvasId: 'home', name: 'Canvas 1', color: 'purple', preview: undefined })
    model.setNamingName('Release prep')
    model.chooseNamingColor('orange')
    model.previewNamingColor('rose')
    expect(model.naming.getSnapshot()).toMatchObject({ color: 'orange', preview: 'rose' })
    model.previewNamingColor(undefined)
    expect(model.naming.getSnapshot()).toMatchObject({ color: 'orange', preview: undefined })
    expect(model.list.getSnapshot()[0]?.color).toBe(PURPLE)
    model.cancelNaming()
    expect(model.list.getSnapshot()[0]).toMatchObject({ name: 'Canvas 1', color: 'purple' })
    model.openRenaming(home.id)
    model.setNamingName('Release prep')
    model.chooseNamingColor('orange')
    model.previewNamingColor('rose')
    await model.confirmNaming()
    expect(model.list.getSnapshot()[0]).toMatchObject({ name: 'Release prep', color: 'orange', isDefault: true })
    model.openRenaming(brandString<CanvasId>('gone'))
    expect(model.naming.getSnapshot()).toBeUndefined()
  })

  it('picks the canvas shown again when the picked one is deleted elsewhere', () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model, memory } = listOf([home, a, b])
    model.openSwitcher()
    model.pickNext()
    memory.externalWrite([{ type: 'delete-canvas', id: a.id }])
    expect(model.menu.getSnapshot()?.selected).toBe('home')
  })

  it('asks before deleting, deletes on yes, and only says no for the default canvas (⇧⌘⌫)', async () => {
    const a = canvasOf('a', 1)
    const { model, memory } = listOf([home, a])
    model.askRemove(home.id)
    expect(model.removal.getSnapshot()).toEqual({ canvasId: 'home', refused: 'default' })
    await model.confirmRemoval()
    expect(memory.sent).toEqual([])
    model.dismissRemoval()
    model.askRemove(a.id)
    expect(model.removal.getSnapshot()).toEqual({ canvasId: 'a' })
    expect(model.list.getSnapshot()).toHaveLength(2)
    await model.confirmRemoval()
    expect(model.removal.getSnapshot()).toBeUndefined()
    expect(model.trash.getSnapshot().map(canvas => canvas.id)).toEqual(['a'])
  })

  it('drops a question about a canvas deleted elsewhere, and asks nothing about a deleted one', () => {
    const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
    const { model, memory } = listOf([home, a, b])
    model.askRemove(a.id)
    memory.externalWrite([{ type: 'delete-canvas', id: a.id }])
    expect(model.removal.getSnapshot()).toBeUndefined()
    model.askRemove(a.id)
    expect(model.removal.getSnapshot()).toBeUndefined()
  })
})
