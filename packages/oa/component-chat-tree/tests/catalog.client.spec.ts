import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { catalogSource } from '../src/client/adapter/catalog.ts'

const source = <T>(value: T) => ({ getSnapshot: () => value })
const summary = (id: string) => ({ id, blank: false, title: id })

interface Window {
  readonly ids: readonly string[]
  readonly byId: Readonly<Record<string, object>>
  readonly projectionsBySession?: Readonly<Record<string, object>>
  readonly sessions: Readonly<Record<string, object>>
  readonly known?: readonly object[]
  readonly workspaces?: readonly object[]
}

/** The services of a window with these conversations. */
function windowOf({ ids, byId, projectionsBySession = {}, sessions, known = [], workspaces = [] }: Window) {
  return Object.assign(new Context(), {
    sessions: { list: source({ phase: 'ready', ids, byId, projectionsBySession }) },
    agentSessions: { sessions: source(new Map(Object.entries(sessions))), known: source(known) },
    workspaces: { list: source({ phase: 'ready', items: workspaces, archivedSessionIds: [], pinnedSessionIds: [] }) },
    remoteAccess: { source: () => source(true) },
    uiSession: { sessionStatus: { ...source(new Map()), readingReady: source(true) } },
    canvas: { components: source([]), focused: source(null) },
    slots: { entries: () => [] },
    hostStatus: { local: { status: source({ state: 'ready' }) } },
  })
}

it('lists an agent\'s Session under the project of its directory, with what it reports it can do and the agent\'s name', () => {
  const entry = (cwd: string, actions: string[], archived = false) => ({ agentId: 'other', cwd, actions, archived })
  const { sessions } = catalogSource(windowOf({
    ids: ['in', 'out', 'blank'], byId: { in: summary('in'), out: summary('out'), blank: { ...summary('blank'), blank: true } },
    sessions: { in: entry('/repo', ['send', 'rename', 'archive']), out: entry('/elsewhere', ['unarchive'], true) }, known: [{ id: 'other', label: 'Other' }],
    workspaces: [{ workspaceId: 'repo', sessionIds: ['blank'], path: '/repo', title: 'repo' }],
  })).getSnapshot()
  expect(sessions).toHaveLength(2)
  const [inProject, elsewhere] = ['in', 'out'].map(id => sessions.find(row => row.id === id))
  expect(inProject).toMatchObject({ project: 'repo', archived: false, cli: { id: 'other', name: 'Other' } })
  expect(inProject?.can).toEqual(expect.arrayContaining(['open', 'rename', 'archive']))
  expect(inProject?.can).not.toContain('stop')
  expect(elsewhere).toMatchObject({ project: null, archived: true })
})

it('lists a conversation in the workspace for no project under no project, until that one is a project the user keeps', () => {
  const unassigned = { workspaceId: 'first', sessionIds: [], path: '/docs/OpenAtelier/default-workspace', title: 'default-workspace' }
  const ctx = windowOf({
    ids: ['agent'], byId: { agent: summary('agent') }, sessions: { agent: { agentId: 'other', cwd: unassigned.path, actions: [], archived: false } },
    workspaces: [unassigned, { workspaceId: 'repo', sessionIds: [], path: '/repo', title: 'repo' }],
  })
  const projectOf = () => catalogSource(ctx).getSnapshot().sessions[0]?.project
  expect(catalogSource(ctx).getSnapshot().projects.map(row => row.id)).toEqual(['repo'])
  expect(projectOf()).toBeNull()
  // Renamed, it is a project the user keeps, as the composer shows it.
  unassigned.title = 'Notes'
  expect(projectOf()).toBe('first')
})

it('leaves it to the parent to be told as archived for a child that went away along with it, and lets that one go on by itself', () => {
  const child = (id: string) => ({ ...summary(id), origin: 'subagent', parentId: 'root' })
  const entry = (more: object) => ({ agentId: 'other', cwd: '/repo', actions: ['unarchive'], archived: true, archivedAt: 5, ...more })
  const { sessions } = catalogSource(windowOf({
    ids: ['root'], byId: { root: summary('root'), along: child('along'), before: child('before') },
    sessions: { root: entry({}), along: entry({ parent: { id: 'root' }, isArchivedAlong: true }), before: entry({ parent: { id: 'root' } }) },
  })).getSnapshot()
  const [root, along, before] = ['root', 'along', 'before'].map(id => sessions.find(row => row.id === id))
  expect([root, along, before].map(row => row?.archived)).toEqual([true, false, true])
  expect([root, along, before].map(row => row?.archivedAt)).toEqual([5, undefined, 5])
  expect(along?.can).toContain('detach')
  expect(along?.can).not.toContain('restore')
  expect(before?.can).toContain('restore')
})

it('has a Session at the time of its last message, and one opened below another at its own last activity', () => {
  const entry = { agentId: 'other', cwd: '/repo', actions: [], archived: false, updatedAt: 90 }
  const promptedAt = (lastPromptAt: number | null) => ({ values: { sessionListMetadata: { blank: false, lastPromptAt } } })
  const { sessions, edges } = catalogSource(windowOf({
    ids: ['agent'], byId: { agent: summary('agent'), child: { ...summary('child'), origin: 'subagent', parentId: 'agent' } },
    projectionsBySession: { agent: promptedAt(40), child: promptedAt(null) },
    sessions: { agent: entry, child: { ...entry, updatedAt: 70 } },
  })).getSnapshot()
  expect(Object.fromEntries(sessions.map(({ id, lastPromptAt, lastActiveAt }) => [id, [lastPromptAt, lastActiveAt]])))
    .toEqual({ agent: [40, 90], child: [undefined, 70] })
  expect(edges).toEqual([{ role: 'agent', parent: 'agent', child: 'child', order: Number.MAX_SAFE_INTEGER }])
})
