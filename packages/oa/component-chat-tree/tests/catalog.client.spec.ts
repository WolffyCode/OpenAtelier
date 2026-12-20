import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { catalogSource } from '../src/client/adapter/catalog.ts'

const source = <T>(value: T) => ({ getSnapshot: () => value })

it.each(['blank', 'side'])('does not treat children of a filtered %s parent as orphans', (reason) => {
  const parent = { id: 'root', blank: reason === 'blank', origin: reason === 'side' ? 'side' : undefined }
  const child = { id: 'child', parentId: 'root', origin: 'subagent' }
  const leaf = { id: 'leaf', parentId: 'child', origin: 'subagent' }
  const ctx = Object.assign(new Context(), {
    sessions: { list: source({
      phase: 'ready', ids: ['root'], byId: { root: parent, child, leaf }, projectionsBySession: {},
    }) },
    workspaces: { list: source({ phase: 'ready', items: [], archivedSessionIds: [], pinnedSessionIds: [] }) },
    remoteAccess: { source: () => source(true) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
  expect(catalogSource(ctx).getSnapshot().sessions.map(item => item.id)).toEqual([])
})

it('cuts both old parent links on release, preserving membership and children even if the parent is filtered', () => {
  const root = { id: 'root', blank: false }
  const child = { id: 'child', parentId: 'root', origin: 'subagent', displayTitle: 'Child' }
  const leaf = { id: 'leaf', parentId: 'child', origin: 'subagent' }
  const ctx = Object.assign(new Context(), {
    sessions: { list: source({
      phase: 'ready', ids: ['root'], byId: { root, child, leaf },
      projectionsBySession: { root: { values: { subagentCatalog: [{ id: 'child', createdAt: 1 }] } } },
    }) },
    workspaces: { list: source({
      phase: 'ready', items: [], archivedSessionIds: ['root'], pinnedSessionIds: [],
      detached: [{ sessionId: 'child', parentId: 'root', workspaceId: 'repo', detachedAt: 42 }],
    }) },
    remoteAccess: { source: () => source(true) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
  expect(catalogSource(ctx).getSnapshot().edges).toEqual([
    { role: 'agent', parent: 'child', child: 'leaf', order: Number.MAX_SAFE_INTEGER },
  ])
  root.blank = true
  const catalog = catalogSource(ctx).getSnapshot()
  expect(catalog.sessions.map(item => item.id)).toEqual(['child', 'leaf'])
  expect(catalog.sessions[0]).toMatchObject({ project: 'repo', detached: { parent: 'root', at: 42 } })
})
