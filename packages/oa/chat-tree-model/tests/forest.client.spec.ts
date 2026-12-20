import { brandString } from '@deepseek-ai/dsh-brand'
import { describe, expect, it } from 'vitest'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { buildForest } from '../src/forest.ts'
import type { Edge as Relation, Status as Activity, Step } from '../src/types.ts'
import { aggregateForest } from '../src/aggregate.ts'

const id = (name: string): OaSessionId => brandString<OaSessionId>(name)
const agent = (parent: string, child: string, order = 0): Relation => ({
  role: 'agent', parent: id(parent), child: id(child), order,
})
const idle: Activity = { running: false, unread: false, failed: false }
const running = { ...idle, running: true }
const build = (sessions: string[], edges: Relation[]) => buildForest(sessions.map(id), edges)

describe('conversation ownership', () => {
  it.each([
    ['self', ['a'], [agent('a', 'a')]],
    ['mutual', ['b', 'a'], [agent('a', 'b'), agent('b', 'a')]],
    ['three nodes', ['c', 'a', 'b'], [agent('a', 'b'), agent('b', 'c'), agent('c', 'a')]],
  ] as const)('keeps one anchor for a rootless cycle: %s', (_, names, edges) => {
    const forest = build([...names], [...edges])
    expect(forest.roots).toEqual([id('a')])
    expect(forest.nodes.size).toBe(names.length)
    const last = [...names].sort().at(-1)!
    expect(forest.nodes.get(id(last))?.children).toEqual([])
    expect(forest.nodes.get(id('a'))?.isCycleAnchor).toBe(true)
  })

  it('keeps cycle outlets nested and promotes the branch of a deleted parent', () => {
    const forest = build(['a', 'd', 'e', 'm', 'n'], [
      agent('d', 'e'), agent('e', 'd'), agent('d', 'a'), agent('missing', 'm'), agent('m', 'n'),
    ])
    expect(forest.roots).toEqual([id('d'), id('m')])
    expect(forest.nodes.get(id('a'))?.owner?.parent).toBe('d')
    expect(forest.nodes.get(id('n'))?.owner?.parent).toBe('m')
  })

  it('keeps the first owner in appearance order across shuffles; ignores duplicate sources and back edges', () => {
    const edges = [
      agent('root', 'a', 2), agent('root', 'z', 1), agent('z', 'child'), agent('z', 'child'),
      agent('child', 'z'), agent('a', 'child'), agent('z', 'missing'),
      agent('start', 'root'),
    ]
    const forest = build(['child', 'root', 'a', 'z', 'start'], edges)
    expect(forest).toEqual(build(['start', 'z', 'a', 'child', 'root'], edges.reverse()))
    expect(forest.nodes.get(id('child'))?.owner?.parent).toBe('z')
    expect(forest.nodes.get(id('z'))?.children).toHaveLength(1)
    expect(forest.nodes.get(id('a'))?.children).toEqual([{ type: 'reference', target: 'child' }])
    const totals = aggregateForest(forest, new Map([[id('child'), running]]))
    expect(totals.get(id('root'))).toMatchObject({ descendants: 3, runningAgents: 1 })
    expect(totals.get(id('a'))).toMatchObject({ descendants: 0, priority: 'done' })
  })

  it('cuts a deep chain once without turning the hidden tail into new roots', () => {
    const names = Array.from({ length: 5000 }, (_, index) => String(index + 1))
    const edges = names.slice(1).map((child, index) => agent(names[index]!, child))
    const forest = build(names, edges)
    expect(forest.roots).toEqual(['1'])
    expect(forest.nodes.size).toBe(32)
    expect(forest.nodes.get(id('32'))?.children).toEqual([{ type: 'limit' }])
    const totals = aggregateForest(forest, new Map([[id('33'), running]]))
    expect(totals.get(id('1'))).toMatchObject({ descendants: 31, truncated: true, running: false })
    const exact = build(names.slice(0, 32), [...edges.slice(0, 31), agent('32', '1')])
    expect(exact.nodes.get(id('32'))?.children).toEqual([])
  })
})

describe('descendant activity', () => {
  it('counts the four roles once, keeps simultaneous running work, and recomputes from current facts', () => {
    const step: Relation = {
      role: 'logical', parent: id('worker'), step: brandString<Step>('read'), order: 1, title: 'Read', status: running,
    }
    const forest = build(['room', 'member', 'worker', 'executor'], [
      { role: 'member', parent: id('room'), child: id('member'), name: 'Maintainer', order: 1 },
      agent('member', 'worker'), step, step,
      { role: 'ticket', ticketId: 'item', parent: id('worker'), child: id('executor'), title: 'Ship', done: false, order: 2 },
    ])
    const states = new Map<OaSessionId, Activity>([
      [id('member'), { ...idle, unread: true }],
      [id('worker'), { ...running, failed: true }],
      [id('executor'), { ...idle, pending: 'plan-review' }],
    ])
    const before = aggregateForest(forest, states)
    expect(before.get(id('room'))).toEqual({
      priority: 'attention', descendants: 4, running: true, runningAgents: 2, truncated: false,
    })
    states.delete(id('executor'))
    expect(aggregateForest(forest, states).get(id('room'))?.priority).toBe('failed')
    states.delete(id('worker'))
    expect(aggregateForest(forest, states).get(id('room'))?.priority).toBe('running')
    expect(before.get(id('room'))?.priority).toBe('attention')
  })
})
