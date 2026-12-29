import { describe, expect, it } from 'vitest'
import { newTab } from '@openatelier/frontend-card'
import { createCanvas, isCanvas } from '../src/records.ts'
import { addCard, closeCard, detach, focus, geometry, inMode, patchTab, pin, reopen, transfer } from '../src/model.ts'
import { destination, ruleFor } from '../src/links.ts'
import { resizedRect } from '../src/gestures.ts'
import { edgeDotsOf } from '../src/layout/edge.ts'
import { NO_INSETS } from '../src/layout/world.ts'
import { dropTargets } from '../src/drop.ts'
import type { LinkItem, Tile } from '../src/types.ts'

const area = { width: 1280, height: 900 }
const initial = createCanvas('画布')
const target = { instanceId: 'test', workspaceId: 'workspace', agentId: 'one' }
const first = newTab({ kind:'oa:chat',target })
const a = addCard(initial,geometry(initial,area),first,undefined,{ x:300,y:120 })
const second = newTab({ kind:'oa:chat',draft:'草稿',target:{ ...target,agentId:'two' } })
const b = addCard(a,geometry(a,area),second,a.cards[0])
const left = b.cards[0]!
const right = b.cards[1]!

describe('canvas lifecycle', () => {
  it('starts empty, keeps the title center on the pointer and uses the V2 12px gap', () => {
    expect(initial.cards).toEqual([])
    expect(left).toMatchObject({ x:80,y:101,w:440,h:360 })
    expect(right).toMatchObject({ x:532,y:101,w:440,h:360 })
    expect(isCanvas(b)).toBe(true)
  })
  it('preserves the latest draft and target when merging, reordering and splitting', () => {
    const latest = patchTab(b,second.id,{ draft:'修改后的草稿' })
    const merged = transfer(latest,right.id,left.id)
    expect(merged.cards).toHaveLength(1)
    const reordered = transfer(merged,left.id,left.id,second.id,first.id)
    expect(reordered.cards[0]?.tabs.map(t => t.id)).toEqual([second.id,first.id])
    const split = detach(reordered,geometry(reordered,area),second.id)
    expect(split.cards[1]?.tabs[0]).toMatchObject({ draft:'修改后的草稿',target:second.target,id:second.id })
    expect(split.cards[1]?.z).toBeGreaterThan(split.cards[0]!.z)
    expect(split.closed).toEqual([])
    expect(isCanvas(split)).toBe(true)
  })
  it('keeps the selected view on close and undo, even after a JSON round-trip', () => {
    const closed = closeCard(b,right)
    expect(closed.focus).toBe(left.id)
    expect(closed.closed[0]?.tabs[0]?.draft).toBe('草稿')
    const restored = reopen(JSON.parse(JSON.stringify(closed)))
    expect(restored.focus).toBe(right.id)
    expect(restored.cards[1]?.tabs[0]).toEqual(second)
    expect(restored.closed).toHaveLength(0)
    expect(isCanvas(restored)).toBe(true)
  })
  it('switches focus only for explicit navigation, keeping background-created cards in their place', () => {
    const next = addCard(b,geometry(b,area),newTab(),right,undefined,true)
    expect(next.focus).toBe(b.focus)
    expect(next.camera).toEqual(b.camera)
    expect(focus(next).focus).toBeUndefined()
  })
  it('freezes screen size and refuses to merge an entire pinned card', () => {
    const fixed = pin(b,geometry(b,area),right)
    const moved = { ...fixed,camera:{ x:200,y:100,zoom:0.5 } }
    expect(geometry(moved,area).screen(moved.cards[1]!)).toMatchObject({ x:right.x,y:right.y,w:right.w,h:right.h })
    expect(transfer(moved,right.id,left.id)).toBe(moved)
    expect(isCanvas(pin(moved,geometry(moved,area),moved.cards[1]!))).toBe(true)
  })
  it.each(['fixed','right','down'] as const)('respects %s bounds without rewriting positions on window resize', (mode) => {
    const canvas = inMode({ ...b,mode, camera:{ x:0,y:0,zoom:0.2 } },area)
    const before = structuredClone(canvas.cards)
    const geo = geometry({ ...canvas,camera:{ x:20,y:15,zoom:1.8 } },{ width:880,height:560 })
    expect(geo.camera.zoom).toBe(1)
    expect(geo.camera.x).toBe(mode === 'right' ? 20 : 0)
    expect(geo.camera.y).toBe(mode === 'down' ? 15 : 0)
    expect(geo.world(right).w).toBeLessThanOrEqual(right.w)
    expect(canvas.cards).toEqual(before)
    expect(isCanvas(canvas)).toBe(true)
  })
  it('rejects duplicate cards, unknown tab kinds and invalid selected tabs including closed data', () => {
    expect(isCanvas({ ...b,cards:[left,left] })).toBe(false)
    expect(isCanvas({ ...b,closed:[right] })).toBe(false)
    expect(isCanvas({ ...b,cards:[{ ...left,selected:right.selected }] })).toBe(false)
    expect(isCanvas({ ...b,camera:{ x:0,y:0,zoom:0 } })).toBe(false)
    expect(isCanvas({ ...b,cards:[{ ...left,tabs:[{ ...first,kind:'legacy' }] }] })).toBe(false)
    expect(isCanvas({ ...b,cards:[{ ...left,tabs:[{ ...first,target:{} }] }] })).toBe(false)
    expect(isCanvas({ ...b,focus:'unrelated' })).toBe(false)
  })
  it('holds opposite edges in place at minimum dimensions', () => {
    expect(resizedRect(left,'nw',{ x:1000,y:1000 })).toEqual({ x:260,y:281,w:260,h:180 })
  })
  it('uses the source component declaration when grouping child destinations', () => {
    const item: LinkItem = { id:'oa:child',label:'子对话',rule:'pin',icon:'g-chat',color:'sky',accepts:() => true }
    const rule = ruleFor(first,item)
    expect(rule).toEqual(ruleFor(structuredClone(first),item))
    expect(rule).not.toEqual(ruleFor(second,item))
    if (rule.choice !== 'pin') throw Error('missing group')
    const next = addCard(b,geometry(b,area),newTab(),right,undefined,true,rule.group)
    expect(destination(next,rule)).toBe(next.cards[2])
    expect(destination(next,{ choice:'existing',cardId:left.id })).toBe(left)
    expect(destination(next,{ choice:'new' })).toBeUndefined()
    expect(ruleFor({ ...first, links:{ [item.id]:{ choice:'new' } } },item)).toEqual({ choice:'new' })
  })
  it('groups nearby edge dots and shows pending approval first', () => {
    const rect = { x:2100,y:350,w:320,h:200 }
    const marks = edgeDotsOf([
      { id:'one',rect,mark:{ level:'info',word:'已完成' } },
      { id:'two',rect,mark:{ level:'action',word:'等你批准' } },
    ],initial.camera,area,NO_INSETS)
    expect(marks).toHaveLength(1)
    expect(marks[0]?.cards).toEqual(['two','one'])
  })
})

describe('component-owned merging', () => {
  const component: Tile = {
    kind:'oa:chat',label:'对话',glyph:'g-chat',color:'sky',
    same: (present,incoming) => !!present.target && present.target.agentId === incoming.target?.agentId,
  }
  const duplicate = newTab({ ...first, name:'另一个视图', draft:'不替换已有的' })
  const twin = addCard(a,geometry(a,area),duplicate,left)
  const from = twin.cards[1]!.id
  it('keeps the resident view of the same agent on both a whole-card and a single-tab merge', () => {
    for (const tabId of [undefined, duplicate.id]) {
      const result = transfer(twin,from,left.id,tabId,undefined,[component])
      expect(result.cards).toHaveLength(1)
      expect(result.cards[0]!.tabs).toEqual([first])
      expect(result.cards[0]!.selected).toBe(first.id)
      expect(isCanvas(result)).toBe(true)
    }
  })
  it('keeps both views when identity is uncertain or no declaration allows a merge', () => {
    expect(transfer(twin,from,left.id).cards[0]!.tabs).toHaveLength(2)
    expect(transfer(twin,from,left.id,undefined,undefined,[{ ...component,same(){throw Error()} }]).cards[0]!.tabs).toHaveLength(2)
    const another = patchTab(twin,duplicate.id,{ hostId:'other' })
    expect(transfer(another,from,left.id,undefined,undefined,[component]).cards[0]!.tabs).toHaveLength(2)
    const drafts = patchTab(patchTab(twin,duplicate.id,{ target:undefined }),first.id,{ target:undefined })
    expect(transfer(drafts,from,left.id,undefined,undefined,[component]).cards[0]!.tabs).toHaveLength(2)
  })
  it('does not de-duplicate on a reorder within the same card', () => {
    const paired = transfer(twin,from,left.id)
    const reordered = transfer(paired,left.id,left.id,duplicate.id,first.id,[component])
    expect(reordered.cards[0]!.tabs).toEqual([duplicate,first])
  })
  it('delivers files only to the selected view of the hit card, or lists choices in foreground order', () => {
    expect(dropTargets(b,()=>true,right.id)).toEqual([second.id])
    expect(dropTargets(b,tab => tab === first.id,right.id)).toEqual([])
    expect(dropTargets(b,()=>true)).toEqual([second.id, first.id])
    expect(dropTargets(transfer(b,right.id,left.id),()=>true,left.id)).toEqual([second.id])
  })
})

it('retains user tabs with or without targets but rejects private point names', () => {
  const canvas = createCanvas('Board')
  const custom = { ...first, kind: 'oa:user.notes.editor' as const, target: undefined }
  const card = { id: 'a-card', x: 0, y: 0, w: 400, h: 280, z: 1, selected: custom.id, tabs: [custom] }
  expect(isCanvas({ ...canvas, cards: [card] })).toBe(true)
  expect(isCanvas({ ...canvas, cards: [{ ...card, tabs: [{ ...custom, target }] }] })).toBe(true)
  expect(isCanvas({ ...canvas, cards: [{ ...card, tabs: [{ ...custom, kind: 'oa:core.private' }] }] })).toBe(false)
})

it('keeps uninstalled official tabs, targets and nested JSON but rejects non-JSON state', () => {
  const sample = (state: unknown) => ({ ...a, cards: [{ ...left, tabs: [{ ...first, kind: 'oa:sample', state }] }] })
  expect(isCanvas(sample({ data: [1, false, null, { text: 'ok' }] }))).toBe(true)
  for (const value of [NaN, Infinity, new Date(), [undefined], { nested: () => true }]) {
    expect(isCanvas(sample(value))).toBe(false)
  }
})

it('a standalone canvas and its tabs share one id space', () => {
  expect(isCanvas({ ...a, id: first.id })).toBe(false)
  expect(isCanvas({ ...a, id: left.id })).toBe(false)
})

it('closing a card does not grow a full canvas by persisting an unnecessary maximize flag', () => {
  for (const maximized of [undefined, false, true]) {
    const card = { ...right, maximized }
    const before = { ...b, cards: [left, card] }
    const closed = closeCard(before, card)
    expect(JSON.stringify(JSON.stringify(closed)).length).toBeLessThanOrEqual(JSON.stringify(JSON.stringify(before)).length)
    expect(closed.closed[0]).not.toHaveProperty('maximized')
    expect(card.maximized).toBe(maximized)
    expect(reopen(closed).cards.map(item => item.id)).toEqual([left.id, right.id])
  }
})
