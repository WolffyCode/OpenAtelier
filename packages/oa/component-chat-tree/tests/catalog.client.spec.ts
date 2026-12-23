import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { catalogSource } from '../src/client/adapter/catalog.ts'

const source = <T>(value: T) => ({ getSnapshot: () => value })
const noAgents = { sessions: source(new Map()), agents: source([]) }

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
    agentSessions: noAgents,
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
    agentSessions: noAgents,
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

it('offers release only for a permitted continuable child with a working directory', () => {
  const root = { id: 'root' }
  const child = { id: 'child', origin: 'subagent', parentId: 'root', cwd: '/repo' }
  let mode = 'continuable'
  let permitted = true
  const ctx = Object.assign(new Context(), {
    sessions: {
      list: source({ phase: 'ready', ids: ['root', 'child'], byId: { root, child }, projectionsBySession: {} }),
      subagentAddress: () => ({ mode }),
    },
    workspaces: { list: source({ phase: 'ready', items: [], archivedSessionIds: ['root'], pinnedSessionIds: [] }) },
    remoteAccess: { source: (_kind: string, _id: string, action: string) => source(action !== 'workspace/detachSubagent' || permitted) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    agentSessions: noAgents,
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
  const can = () => catalogSource(ctx).getSnapshot().sessions.find(row => row.id === 'child')?.can
  expect(can()).toContain('detach')
  for (mode of ['unknown', 'one-shot', 'external']) expect(can()).not.toContain('detach')
  mode = 'continuable'
  permitted = false
  expect(can()).not.toContain('detach')
  permitted = true
  child.cwd = ''
  expect(can()).not.toContain('detach')
})

it('offers reveal for a child whose project membership comes from its parent', () => {
  const root = { id: 'root', cwd: '/repo' }
  const child = { id: 'child', origin: 'subagent', parentId: 'root', cwd: '/repo/child' }
  const ctx = Object.assign(new Context(), {
    sessions: {
      list: source({ phase: 'ready', ids: ['root', 'child'], byId: { root, child }, projectionsBySession: {} }),
      subagentAddress: () => ({ mode: 'one-shot' }),
    },
    workspaces: { list: source({
      phase: 'ready', items: [{ workspaceId: 'repo', sessionIds: ['root'], path: '/repo' }],
      archivedSessionIds: ['root'], pinnedSessionIds: [],
    }) },
    remoteAccess: { source: () => source(true) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    agentSessions: noAgents,
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
  const readChild = () => catalogSource(ctx).getSnapshot().sessions.find(row => row.id === 'child')
  expect(readChild()?.can).toContain('reveal')
  child.cwd = ''
  expect(readChild()?.can).not.toContain('reveal')
})

it('lists an agent\'s Session under the project of its directory, with what it reports it can do and the agent\'s name', () => {
  const summary = (id: string) => ({ id, blank: false, title: id })
  const entry = (cwd: string, actions: string[], archived = false) => ({ agentId: 'other', cwd, actions, archived })
  const ctx = Object.assign(new Context(), {
    sessions: { list: source({
      phase: 'ready', ids: ['in', 'out', 'own'], byId: { in: summary('in'), out: summary('out'), own: summary('own') }, projectionsBySession: {},
    }) },
    workspaces: { list: source({
      phase: 'ready', items: [{ workspaceId: 'repo', sessionIds: ['own'], path: '/repo', title: 'repo' }], archivedSessionIds: [], pinnedSessionIds: [],
    }) },
    remoteAccess: { source: () => source(true) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    agentSessions: {
      sessions: source(new Map([['in', entry('/repo', ['send', 'rename', 'archive'])], ['out', entry('/elsewhere', ['unarchive'], true)]])),
      agents: source([{ id: 'main', label: 'Main', embedded: true }, { id: 'other', label: 'Other' }]),
    },
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
  const { sessions } = catalogSource(ctx).getSnapshot()
  const [inProject, elsewhere, own] = ['in', 'out', 'own'].map(id => sessions.find(row => row.id === id))
  expect(inProject).toMatchObject({ project: 'repo', archived: false, cli: { id: 'other', name: 'Other' } })
  expect(inProject?.can).toEqual(expect.arrayContaining(['open', 'rename', 'archive']))
  expect(inProject?.can).not.toContain('stop')
  expect(elsewhere).toMatchObject({ project: null, archived: true })
  expect(own).toMatchObject({ project: 'repo', cli: { id: 'main', name: 'Main' } })
})

it('lists the conversations of the workspace for no project under no project, and one moved to a project under that one', () => {
  const summary = (id: string) => ({ id, blank: false, title: id })
  const unassigned = { workspaceId: 'first', sessionIds: ['old', 'moved'], path: '/docs/OpenAtelier/default-workspace', title: 'default-workspace' }
  const repo = { workspaceId: 'repo', sessionIds: [] as string[], path: '/repo', title: 'repo' }
  const ctx = Object.assign(new Context(), {
    sessions: { list: source({
      phase: 'ready', ids: ['old', 'moved', 'agent'], byId: { old: summary('old'), moved: summary('moved'), agent: summary('agent') },
      projectionsBySession: {},
    }) },
    workspaces: { list: source({ phase: 'ready', items: [unassigned, repo], archivedSessionIds: [], pinnedSessionIds: [] }) },
    remoteAccess: { source: () => source(true) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    agentSessions: {
      sessions: source(new Map([['agent', { agentId: 'other', cwd: unassigned.path, actions: [], archived: false }]])), agents: source([]),
    },
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
  const projectsOf = () => Object.fromEntries(catalogSource(ctx).getSnapshot().sessions.map(row => [row.id, row.project]))
  expect(catalogSource(ctx).getSnapshot().projects.map(row => row.id)).toEqual(['repo'])
  expect(projectsOf()).toEqual({ old: null, moved: null, agent: null })
  unassigned.sessionIds = ['old']
  repo.sessionIds = ['moved']
  expect(projectsOf()).toEqual({ old: null, moved: 'repo', agent: null })
  // Renamed, it is a project the user keeps, as the composer shows it.
  unassigned.title = 'Notes'
  expect(projectsOf()).toEqual({ old: 'first', moved: 'repo', agent: 'first' })
})

it('has an agent\'s Session at the time of its last message, and one opened below another at its own last activity', () => {
  const summary = (id: string) => ({ id, blank: false, title: id })
  const entry = { agentId: 'other', cwd: '/repo', actions: [], archived: false, updatedAt: 90 }
  const promptedAt = (lastPromptAt: number | null) => ({ values: { sessionListMetadata: { blank: false, lastPromptAt } } })
  const ctx = Object.assign(new Context(), {
    sessions: { list: source({
      phase: 'ready', ids: ['agent', 'own'],
      byId: { agent: summary('agent'), own: summary('own'), child: { ...summary('child'), origin: 'subagent', parentId: 'agent' } },
      projectionsBySession: { agent: promptedAt(40), own: promptedAt(20), child: promptedAt(null) },
    }) },
    workspaces: { list: source({ phase: 'ready', items: [], archivedSessionIds: [], pinnedSessionIds: [] }) },
    remoteAccess: { source: () => source(true) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    agentSessions: { sessions: source(new Map([['agent', entry], ['child', { ...entry, updatedAt: 70 }]])), agents: source([]) },
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
  const { sessions } = catalogSource(ctx).getSnapshot()
  expect(Object.fromEntries(sessions.map(({ id, lastPromptAt, lastActiveAt }) => [id, [lastPromptAt, lastActiveAt]])))
    .toEqual({ agent: [40, 90], own: [20, undefined], child: [undefined, 70] })
})
