import { explanation } from '../src/availability.ts'
import { describe, expect, it } from 'vitest'
import { GRID_SIZE, MIN_SIZE, mostUrgent, newTab, withoutTab, withTabs, type CardRecord } from '../src/records.ts'

describe('tab identity and placement', () => {
  const target = { instanceId: 'instance', workspaceId: 'workspace', agentId: 'agent' }
  const one = newTab({ kind: 'oa:chat', target })
  const two = newTab()
  const three = newTab()
  const card: CardRecord = { id: 'a', x: 4, y: 11, z: 3, ...GRID_SIZE, selected: two.id, tabs: [one, two, three] }
  it('copies only the presentation identity', () => {
    const copy = newTab(one)
    expect(copy.id).not.toBe(one.id)
    expect(copy.target).toBe(one.target)
  })
  it('retains the order of incoming tabs and never duplicates a tab on reorder', () => {
    expect(withTabs(card, [two], two.id, one.id).tabs).toEqual([two, one, three])
    expect(withTabs(card, [one, two], one.id).tabs).toEqual([three, one, two])
    expect(card.tabs).toEqual([one, two, three])
  })
  it('keeps the next surviving tab selected, or the previous at the end', () => {
    const removed = withoutTab(card, two.id)!
    expect(removed.selected).toBe(three.id)
    const last = withoutTab(removed, three.id)!
    expect(last.selected).toBe(one.id)
    expect(withoutTab(last, one.id)).toBeUndefined()
    expect(withoutTab(card, one.id)?.selected).toBe(two.id)
    expect(withoutTab(card, 'missing')).toBe(card)
  })
  it('carries the V2 grid and minimum dimensions', () => {
    expect(GRID_SIZE).toEqual({ w: 480, h: 360 })
    expect(MIN_SIZE).toEqual({ w: 260, h: 180 })
  })
})

it('follows V2 urgency for the whole frame, preserving source order at equal priority', () => {
  const current = { status:'执行中' }
  const first = { status:'等你批准' }
  const second = { status:'等你批准' }
  const failure = { status:'出错' }
  expect(mostUrgent([current,first,second])).toBe(first)
  expect(mostUrgent([first,current,failure])).toBe(failure)
  expect(mostUrgent([{ status:'' },undefined])).toBeUndefined()
})

it('distinguishes missing, incompatible and unsupported component failures', () => {
  expect(explanation({ kind:'missing' },'对话').title).toBe('对话找不到了')
  expect(explanation({ kind:'broken-state' },'对话').detail).toContain('原来的东西没动')
  expect(explanation({ kind:'not-supported-yet',reason:'x' },'对话').detail).toBe('x')
  for (const kind of ['no-plugin','needs-plugin'] as const) {
    expect(explanation({ kind,label:'A' },'B').title).toContain('「A」')
  }
})
