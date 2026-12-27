/**
 * Web reference source coverage: Remote-backed file/session discovery,
 * deterministic ordering and labels, quoted-path suppression, pick projections, codec
 * round-trip, and registration lifecycle.
 */
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SessionInputShell } from '@deepseek-ai/dsh-client-ui-conversation/src/client/input/facade.ts'
import { UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/src/client/conversation/assembly.ts'
import {
  FileReference, FolderReference, type FileReferenceInjected, type PathPresenceInjected,
} from '../src/client/FileReference.tsx'
import type { PathStat } from '../src/client/path-presence.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, TestSessions } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionFixture } from '@deepseek-ai/dsh-client-test-runtime'
import type {
  CandidateRequest, ClientSessionContext, InputTriggerCandidate, InputTriggerSource,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { FileReferenceCandidate } from '@deepseek-ai/dsh-file-reference/types'
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'

const sid = (value: string): SessionId => value as SessionId
const session: ClientSessionContext = { sessionId: sid('target') }
const HOME = '/Users/dev'

type RemoteEnvelope<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: string; message: string; details: object } }

type RemoteLookup<T> = (
  agentId: SessionId,
  query: string,
  signal?: AbortSignal,
) => Promise<RemoteEnvelope<T[]>>

function request(
  query: string,
  options: { quoted?: boolean; signal?: AbortSignal } = {},
): CandidateRequest {
  return {
    query,
    quoted: options.quoted ?? false,
    position: 'inline',
    drilled: false,
    signal: options.signal ?? new AbortController().signal,
  }
}

function TextSlotDeclaration(
  _props: PropsRenderSlots<'conversation.user.text.node' | 'conversation.input.overlay' | 'shell.overlay'>,
): null {
  return null
}

async function installTextSlots(ctx: Context, sessions: TestSessions): Promise<void> {
  new UiConversation(ctx, sessions)
  await ctx.plugin(SlotRegistry).await()
  ctx.slots.register({
    name: 'root',
    children: {
      'conversation.user.text.node': { kind: 'keyed', scope: 'session' },
      'conversation.input.overlay': { kind: 'list', scope: 'session' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    },
  }, TextSlotDeclaration)
}

async function bench(
  files: RemoteLookup<FileReferenceCandidate> = vi.fn(() => Promise.resolve({
    ok: true as const,
    value: [
      { path: 'src', kind: 'directory' as const },
      { path: 'docs/a b.md', kind: 'file' as const },
    ],
  })),
  listed: Record<string, {
    updatedAt: number
    origin?: 'subagent'
    parentId?: SessionId
    projectionValues?: { title?: string | null }
  }> = {},
  opening: Pick<SessionFixture, 'initialOpen' | 'snapshot'> = {},
  stat: PathStat = vi.fn<PathStat>(() => new Promise(() => {})),
) {
  const ctx = new Context()
  ctx.provide('sidebarRight', { openResource: vi.fn() })
  let source: InputTriggerSource | undefined
  ctx.provide('inputTriggers', {
    registerSource(candidate: InputTriggerSource) {
      source = candidate
      return () => { source = undefined }
    },
  })
  class RemoteService extends Service {
    readonly $host = { home: HOME, isLoopback: true }

    constructor(serviceCtx: Context) {
      super(serviceCtx, 'remote')
    }
  }
  new RemoteService(ctx)
  ctx.provide('remote.fileReferences', { list: files })
  ctx.provide('remote.workspaceFiles', { stat })
  ctx.provide('locale', new LocaleRuntime(ctx))
  const sessionStore = new TestSessions(async (action) => { await action() }, ctx)
  onTestFinished(async () => {
    await sessionStore.disposeScopes()
    await ctx.fiber.dispose()
  })
  ctx.provide('sessions', sessionStore)
  const summary = listed[session.sessionId]
  await sessionStore.add({ id: session.sessionId, ...opening, ...summary === undefined ? {} : { summary } })
  for (const [id, summary] of Object.entries(listed)) {
    if (id !== session.sessionId) await sessionStore.add({ id, summary })
  }
  await installTextSlots(ctx, sessionStore)
  const owner = sessionStore.retainFor(ctx, session.sessionId)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  if (source === undefined) throw new Error('reference source was not registered')
  return { ctx, fiber, source, sessions: sessionStore, owner }
}

/** The Session-bound presence face a file or folder text node entry injects. */
function injectedPresence(ctx: Context, key: 'file' | 'folder'): (id: SessionId) => PathPresenceInjected {
  const entry = ctx.slots.entries('conversation.user.text.node').find(candidate => candidate.options.key === key)!
  return entry.inject as NonNullable<typeof entry.inject> & ((id: SessionId) => PathPresenceInjected)
}

describe('apply', () => {
  it('declares its services and releases the @ reference registration on disposal', async () => {
    expect(inject).toEqual([
      'inputTriggers', 'locale', 'sessions', 'remote', 'remote.fileReferences',
      'remote.workspaceFiles', 'sidebarRight', 'slots', 'uiConversation',
    ])
    const { fiber } = await bench()
    let registered: InputTriggerSource | undefined
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    ctx.provide('sidebarRight', { openResource: vi.fn() })
    ctx.provide('inputTriggers', {
      registerSource(source: InputTriggerSource) {
        registered = source
        return () => { registered = undefined }
      },
    })
    class RemoteService extends Service {
      readonly $host = { home: undefined, isLoopback: false }

      constructor(serviceCtx: Context) {
        super(serviceCtx, 'remote')
      }
    }
    new RemoteService(ctx)
    ctx.provide('remote.fileReferences', { list: () => Promise.resolve({ ok: true, value: [] }) })
    ctx.provide('remote.workspaceFiles', { stat: vi.fn() })
    ctx.provide('locale', new LocaleRuntime(ctx))
    const sessions = new TestSessions(async (action) => { await action() }, ctx)
    onTestFinished(() => sessions.disposeScopes())
    ctx.provide('sessions', sessions)
    await installTextSlots(ctx, sessions)
    const ownFiber = ctx.plugin({ inject: [...inject], apply })
    await ownFiber.await()
    expect(registered).toMatchObject({ trigger: '@', name: 'reference', showGroupTitle: false })
    expect(ctx.uiConversation.userText.entries().map(rule => rule.id)).toEqual(['file', 'folder'])
    expect(ctx.slots.entries('conversation.user.text.node')).toMatchObject([
      { options: { key: 'file' }, component: FileReference },
      { options: { key: 'folder' }, component: FolderReference },
    ])
    expect(ctx.slots.entries('conversation.user.text.node')[0]?.inject).toBeTypeOf('function')
    await ownFiber.dispose()
    expect(registered).toBeUndefined()
    expect(ctx.uiConversation.userText.entries()).toHaveLength(0)
    expect(ctx.slots.entries('conversation.user.text.node')).toHaveLength(0)
    await fiber.dispose()
  })

  it('adds the file menu action and the Session drop targets when their optional services arrive', async () => {
    const { ctx, fiber } = await bench()
    const overlays = (): unknown[] => (['conversation.input.overlay', 'shell.overlay'] as const)
      .flatMap(slot => ctx.slots.entries(slot).map(entry => [slot, entry.options.id]))
    const register = vi.fn(() => () => {})
    ctx.provide('contextMenus', { register })
    await Promise.resolve()
    expect(register).not.toHaveBeenCalled()
    expect(overlays()).toEqual([])

    ctx.provide('conversation', { input: { for: vi.fn() } })
    await vi.waitFor(() => { expect(register).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'reference.file', target: 'file' })) })
    expect(overlays()).toEqual([
      ['conversation.input.overlay', 'reference.session-drop'], ['shell.overlay', 'reference.session-drop'],
    ])
    await fiber.dispose()
    expect(overlays()).toEqual([])
  })

  it('the node half applies without host-side behavior', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })
})

describe('candidates', () => {
  it('waits for initial history before the lookup and releases its reference after it settles', async () => {
    const opened = Promise.withResolvers<undefined>()
    const response = Promise.withResolvers<RemoteEnvelope<FileReferenceCandidate[]>>()
    const files = vi.fn(() => response.promise)
    const b = await bench(files, {}, { initialOpen: () => opened.promise })
    try {
      const pending = b.source.candidates(session, request(''))
      expect(b.sessions.retainInfo(session.sessionId).getSnapshot().retainedBy.referenceCandidates).toBe(1)
      expect(files).not.toHaveBeenCalled()
      opened.resolve(undefined)
      await vi.waitFor(() => { expect(files).toHaveBeenCalledOnce() })
      expect(b.sessions.retainInfo(session.sessionId).getSnapshot().referenceCount).toBe(2)
      response.resolve({ ok: true, value: [] })
      await expect(pending).resolves.toEqual([])
      expect(b.sessions.retainInfo(session.sessionId).getSnapshot().referenceCount).toBe(1)
    } finally {
      opened.resolve(undefined)
      response.resolve({ ok: true, value: [] })
    }
  })

  it.each([true, false])('refuses an unsuccessful history open (reported error: %s)', async (reported) => {
    const error = new RemoteError('gateway/internal', 'history unavailable', {})
    const files = vi.fn(() => Promise.resolve({ ok: true as const, value: [] }))
    const b = await bench(files, {}, { snapshot: { openState: 'error', openError: reported ? error : null } })
    await expect(b.source.candidates(session, request(''))).rejects.toThrow(reported ? 'history unavailable' : 'is not open')
    expect(files).not.toHaveBeenCalled()
    expect(b.sessions.retainInfo(session.sessionId).getSnapshot().referenceCount).toBe(1)
  })

  it('does not reopen a released Session for candidates', async () => {
    const b = await bench()
    b.owner.release()
    await expect(b.source.candidates(session, request(''))).rejects.toThrow('require a retained session')
    expect(b.sessions.binding(session.sessionId)).toBeUndefined()
  })

  it('cancels a query waiting for history without starting the lookup', async () => {
    const opened = Promise.withResolvers<undefined>()
    const controller = new AbortController()
    const files = vi.fn(() => Promise.resolve({ ok: true as const, value: [] }))
    const b = await bench(files, {}, { initialOpen: () => opened.promise })
    try {
      const pending = b.source.candidates(session, request('', { signal: controller.signal }))
      const reason = new Error('query cancelled')
      const rejected = expect(pending).rejects.toBe(reason)
      controller.abort(reason)
      await rejected
      expect(files).not.toHaveBeenCalled()
      expect(b.sessions.retainInfo(session.sessionId).getSnapshot().referenceCount).toBe(1)
    } finally {
      opened.resolve(undefined)
    }
  })

  it('lists files and folders with stable labels', async () => {
    const { source } = await bench()
    await expect(source.candidates(session, request('re'))).resolves.toEqual([
      {
        name: 'src/', icon: 'folder', section: 'Files & folders', drill: true,
        value: JSON.stringify({ fileKind: 'directory', label: 'src', mention: '@src/' }),
      },
      expect.objectContaining({ name: 'a b.md', description: 'docs', icon: 'file', section: 'Files & folders' }),
    ])
  })


  it('inserts a file listed for an open quoted path in quotes, and lists none when the lookup failed', async () => {
    const files = vi.fn()
      .mockResolvedValueOnce({
        ok: true as const,
        value: [{ path: 'README.md', kind: 'file' as const }],
      })
      .mockResolvedValueOnce({
        ok: false as const,
        error: new RemoteError('gateway/internal', 'file scan failed', {}),
      })
    const { source } = await bench(files)
    const quoted = await source.candidates(session, request('READ', { quoted: true }))
    expect(quoted).toEqual([expect.objectContaining({ name: 'README.md', icon: 'file' })])
    expect(source.onPick({
      candidate: quoted[0]!,
      session,
      position: 'inline',
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 6, draftRev: 1 },
    })).toEqual({
      insert: {
        source: 'reference',
        ref: '@"README.md"',
        label: 'README.md',
        appearance: 'file',
        clipboardText: '@"README.md"',
      },
    })
    await expect(source.candidates(session, request('research'))).resolves.toEqual([])
  })

  it('drops a completed result when the query signal was superseded', async () => {
    const controller = new AbortController()
    const gate = Promise.withResolvers<RemoteEnvelope<FileReferenceCandidate[]>>()
    const files = vi.fn(() => gate.promise)
    const { source } = await bench(files)
    const pending = source.candidates(session, request('', { signal: controller.signal }))
    await vi.waitFor(() => { expect(files).toHaveBeenCalledOnce() })
    controller.abort()
    gate.resolve({ ok: true, value: [] })
    await expect(pending).resolves.toEqual([])
  })

  it('treats a Remote failure as no files, and filters paths that cannot be mentioned', async () => {
    const files = vi.fn(() => Promise.resolve({
      ok: true as const,
      value: [{ path: 'bad\nname', kind: 'file' as const }],
    }))
    const { source } = await bench(files)
    await expect(source.candidates(session, request('bad'))).resolves.toEqual([])

    files.mockResolvedValueOnce({
      ok: false as const,
      error: new RemoteError('gateway/internal', 'file lookup failed', {}),
    } as never)
    await expect(source.candidates(session, request('bad'))).resolves.toEqual([])
  })

})

describe('directory header', () => {
  const drilledRequest = (query: string, quoted = false): CandidateRequest => ({
    query,
    quoted,
    position: 'inline',
    drilled: true,
    signal: new AbortController().signal,
  })

  it('publishes no header for a query the user typed', async () => {
    const { source } = await bench()
    expect(source.header?.(session, { query: 'src/module1/', drilled: false })).toBeUndefined()
  })

  it('publishes no header until a drilled query names a directory', async () => {
    const { source } = await bench()
    expect(source.header?.(session, { query: 'src', drilled: true })).toBeUndefined()
  })

  it('trails the workspace root down to the directory being listed', async () => {
    const { source } = await bench()
    expect(source.header?.(session, { query: 'src/module1/ind', drilled: true })).toEqual([
      { label: 'Workspace', value: JSON.stringify({ fileKind: 'directory', label: 'Workspace', mention: '@' }) },
      { label: 'src', value: JSON.stringify({ fileKind: 'directory', label: 'src', mention: '@src/' }) },
      {
        label: 'module1',
        value: JSON.stringify({ fileKind: 'directory', label: 'module1', mention: '@src/module1/' }),
        current: true,
      },
    ])
  })

  it('keeps an open quote across every crumb of a quoted descent', async () => {
    const { source } = await bench()
    const crumbs = source.header?.(session, { query: 'my dir/sub/', quoted: true, drilled: true })
    expect(crumbs?.map(crumb => JSON.parse(crumb.value) as { mention: string }).map(value => value.mention))
      .toEqual(['@"', '@"my dir/', '@"my dir/sub/'])
  })

  it('publishes no header when a segment cannot be written back as mention text', async () => {
    const { source } = await bench()
    expect(source.header?.(session, { query: 'ok/we\u0001ird/', drilled: true })).toBeUndefined()
  })

  it('returns to a crumb through the same drill outcome a folder row uses', async () => {
    const { source } = await bench()
    const crumbs = source.header?.(session, { query: 'src/module1/', drilled: true })
    expect(source.onPick({
      candidate: { name: 'src', value: crumbs?.[1]?.value ?? '' },
      session,
      position: 'inline',
      via: 'menu',
      action: 'drill',
      span: { start: 0, end: 13, draftRev: 1 },
    })).toEqual({ text: '@src/', continue: true })
  })

  it('drops the row location a drilled listing already shows in its header', async () => {
    const files = vi.fn(() => Promise.resolve({
      ok: true as const,
      value: [{ path: 'src/module1/index.html', kind: 'file' as const }],
    }))
    const { source } = await bench(files)
    await expect(source.candidates(session, drilledRequest('src/module1/'))).resolves.toEqual([
      expect.objectContaining({ name: 'index.html', icon: 'file' }),
    ])
    const [row] = await source.candidates(session, drilledRequest('src/module1/'))
    expect(row).not.toHaveProperty('description')
  })
})

describe('pick and codec', () => {
  const pickAs = (action: 'pick' | 'drill') =>
    (source: InputTriggerSource, candidate: InputTriggerCandidate) => source.onPick({
      candidate,
      session,
      position: 'inline',
      via: 'menu',
      action,
      span: { start: 0, end: 1, draftRev: 1 },
    })
  const pick = pickAs('pick')
  const drill = pickAs('drill')

  it('settles files and directories as atomic icon labels; drill keeps directory completion open', async () => {
    const { source } = await bench()
    const [directory, file] = await source.candidates(session, request(''))
    expect(directory?.drill).toBe(true)
    expect(file?.drill).toBeUndefined()
    expect(pick(source, directory!)).toEqual({
      insert: {
        source: 'reference',
        ref: '@src/',
        label: 'src/',
        appearance: 'folder',
        clipboardText: '@src/',
      },
    })
    expect(drill(source, directory!)).toEqual({ text: '@src/', continue: true })
    expect(pick(source, file!)).toEqual({
      insert: {
        source: 'reference',
        ref: '@"docs/a b.md"',
        label: 'a b.md',
        appearance: 'file',
        clipboardText: '@"docs/a b.md"',
      },
    })
    const [quotedDirectory] = await source.candidates(session, request('', { quoted: true }))
    expect(drill(source, quotedDirectory!)).toEqual({ text: '@"src/', continue: true })
  })

  it('confirms settled file and folder picks for the picking Session; a drill confirms nothing', async () => {
    const stat = vi.fn<PathStat>(() => new Promise(() => {}))
    const { ctx, source } = await bench(undefined, {}, {}, stat)
    const [directory, file] = await source.candidates(session, request(''))
    const folderFace = injectedPresence(ctx, 'folder')
    const fileFace = injectedPresence(ctx, 'file')
    drill(source, directory!)
    expect(folderFace(session.sessionId).keyedHooks.pathPresence('src/').getSnapshot()).toBeUndefined()
    pick(source, directory!)
    pick(source, file!)
    expect(folderFace(session.sessionId).keyedHooks.pathPresence('src/').getSnapshot()).toBe('present')
    expect(fileFace(session.sessionId).keyedHooks.pathPresence('docs/a b.md').getSnapshot()).toBe('present')
    expect(folderFace(sid('other')).keyedHooks.pathPresence('src/').getSnapshot()).toBeUndefined()
    folderFace(session.sessionId).keyedHooks.pathPresence('src/').subscribe(vi.fn())
    expect(stat).not.toHaveBeenCalled()
  })

  it('writes settled picks by absolute path once the Session directory is known; a drill keeps the listed text', async () => {
    const stat = vi.fn<PathStat>(() => new Promise(() => {}))
    const { ctx, source, sessions } = await bench(undefined, {}, {}, stat)
    await sessions.updateSummary(session.sessionId, { cwd: '/workspace' })
    await sessions.setProjection(session.sessionId, 'workingDirectory', '/workspace/.agents/worktrees/w')
    const [directory, file] = await source.candidates(session, request(''))
    expect(pick(source, directory!)).toEqual({
      insert: {
        source: 'reference',
        ref: '@/workspace/.agents/worktrees/w/src/',
        label: 'src/',
        appearance: 'folder',
        clipboardText: '@/workspace/.agents/worktrees/w/src/',
      },
    })
    expect(pick(source, file!)).toEqual({
      insert: {
        source: 'reference',
        ref: '@"/workspace/.agents/worktrees/w/docs/a b.md"',
        label: 'a b.md',
        appearance: 'file',
        clipboardText: '@"/workspace/.agents/worktrees/w/docs/a b.md"',
      },
    })
    expect(drill(source, directory!)).toEqual({ text: '@src/', continue: true })
    // A settled quoted folder closes the quote that its listed spelling leaves open for a descent.
    const [quotedDirectory] = await source.candidates(session, request('', { quoted: true }))
    expect(pick(source, quotedDirectory!)).toMatchObject({ insert: { ref: '@"/workspace/.agents/worktrees/w/src/"' } })
    // The sent echo carries the absolute path, so that path is the one confirmed.
    expect(injectedPresence(ctx, 'folder')(session.sessionId).keyedHooks
      .pathPresence('/workspace/.agents/worktrees/w/src/').getSnapshot()).toBe('present')
    expect(injectedPresence(ctx, 'file')(session.sessionId).keyedHooks
      .pathPresence('/workspace/.agents/worktrees/w/docs/a b.md').getSnapshot()).toBe('present')
    expect(stat).not.toHaveBeenCalled()
  })

  it('keeps the listed spelling when the absolute path cannot be written as a mention', async () => {
    const { source, sessions } = await bench()
    await sessions.updateSummary(session.sessionId, { cwd: '/work"space' })
    const [directory] = await source.candidates(session, request(''))
    expect(pick(source, directory!)).toMatchObject({ insert: { ref: '@src/', clipboardText: '@src/' } })
  })

  it('ignores candidates that do not carry a source-owned value', async () => {
    const { source } = await bench()
    expect(pick(source, { name: 'foreign candidate' })).toBeUndefined()
  })
})

describe('reference preview', () => {
  it('stats each mention through its rendering Session and aborts outstanding stats on disposal', async () => {
    const stat = vi.fn<PathStat>(() => new Promise(() => {}))
    const { ctx, fiber } = await bench(undefined, {}, {}, stat)
    injectedPresence(ctx, 'file')(session.sessionId).keyedHooks.pathPresence('LICENSE').subscribe(vi.fn())
    injectedPresence(ctx, 'folder')(sid('other')).keyedHooks.pathPresence('docs/').subscribe(vi.fn())
    expect(stat.mock.calls.map(([id, path]) => [id, path])).toEqual([['target', 'LICENSE'], ['other', 'docs/']])
    expect(stat.mock.calls.some(([, , signal]) => signal.aborted)).toBe(false)
    await fiber.dispose()
    expect(stat.mock.calls.every(([, , signal]) => signal.aborted)).toBe(true)
  })

  it('binds each inline file action to its originating Session', async () => {
    const { ctx, sessions } = await bench()
    const entry = ctx.slots.entries('conversation.user.text.node').find(candidate => candidate.options.key === 'file')!
    const factory = entry.inject as NonNullable<typeof entry.inject> & ((id: SessionId) => FileReferenceInjected)
    const openResource = vi.spyOn(ctx.sidebarRight, 'openResource')
    factory(session.sessionId).openFile('docs/a b.md')
    factory(sid('other')).openFile('notes.md')
    const file = factory(session.sessionId)
    await sessions.updateSummary(session.sessionId, { cwd: '/workspace' })
    await sessions.setProjection(session.sessionId, 'workingDirectory', '/workspace/elsewhere')
    expect(file.resolveFilePath('docs/a b.md')).toBe('/workspace/elsewhere/docs/a b.md')
    expect(factory(sid('other')).resolveFilePath('/absolute.md')).toBe('/absolute.md')
    expect(openResource.mock.calls).toEqual([
      ['dsh-resource://file/session/target/docs/a%20b.md', { origin: 'target' }],
      ['dsh-resource://file/session/other/notes.md', { origin: 'other' }],
    ])
  })

  it('opens plain and quoted file references without treating folders or sessions as files', async () => {
    const { ctx, source, fiber } = await bench()
    const openResource = vi.spyOn(ctx.sidebarRight, 'openResource')
    expect(source.openReference?.(session, { ref: '@notes/readme.md', appearance: 'file' })).toBe(true)
    expect(source.openReference?.(session, { ref: '@"docs/a b.md"', appearance: 'file' })).toBe(true)
    expect(openResource).toHaveBeenNthCalledWith(1, 'dsh-resource://file/session/target/notes/readme.md', { origin: 'target' })
    expect(openResource).toHaveBeenNthCalledWith(2, 'dsh-resource://file/session/target/docs/a%20b.md', { origin: 'target' })
    expect(source.openReference?.(session, { ref: '@docs/', appearance: 'folder' })).toBe(false)
    expect(source.openReference?.(session, { ref: '@[Research](dsh-session:abc)', appearance: 'session' })).toBe(false)
    expect(openResource).toHaveBeenCalledTimes(2)
    await fiber.dispose()
  })
})

describe('Session-owned file references', () => {
  async function localReferences(path: string, kind: FileReferenceCandidate['kind'] = 'file') {
    const remote = vi.fn<RemoteLookup<FileReferenceCandidate>>()
    const { ctx, source } = await bench(remote)
    const draft = { sessionId: sid('draft') }
    let cwd = '/project'
    const list = vi.fn(async () => [{ path, kind }])
    const write = vi.fn((_id: SessionId, absolute: string, type: FileReferenceCandidate['kind']) => {
      const name = absolute.startsWith(cwd + '/') ? absolute.slice(cwd.length + 1) : absolute
      const suffix = type === 'directory' ? '/' : ''
      return '"' + name.replace(/"/gu, '\\"') + suffix + '"'
    })
    ctx.provide('sessionSources', { referencesOf: (id: SessionId) => id === draft.sessionId ? { list, write } : undefined })
    const signal = new AbortController().signal
    async function select() {
      const [candidate] = await source.candidates(draft, request('part', { signal }))
      if (!candidate) throw new Error('Missing candidate')
      const result = source.onPick({
        candidate, session: draft, action: 'pick', position: 'inline', via: 'menu', span: { start: 0, end: 5, draftRev: 1 },
      })
      if (typeof result !== 'object' || !('insert' in result)) throw new Error('Missing reference')
      return result.insert
    }
    const codec = source.codec
    if (!codec) throw new Error('Missing codec')
    return { draft, signal, select, codec, list, write, remote, change: (next: string) => { cwd = next } }
  }

  it('lists for a draft before a Host Session exists and uses the directory at send time', async () => {
    const b = await localReferences('/project/part/file.ts')
    const chip = await b.select()
    expect(b.list).toHaveBeenCalledWith(b.draft.sessionId, 'part', b.signal)
    expect(b.remote).not.toHaveBeenCalled()
    expect(chip.clipboardText).toBe('"part/file.ts"')
    b.change('/project/part')
    expect(await b.codec.serialize(chip.ref, b.signal, b.draft)).toBe('"file.ts"')
    expect(b.write).toHaveBeenLastCalledWith(b.draft.sessionId, '/project/part/file.ts', 'file')
  })

  it('uses the same writer for dropped paths while leaving Session drops and Host sessions unchanged', async () => {
    const b = await localReferences('/project/src', 'directory')
    const dropped = '@"/project/src/"'
    expect(await b.codec.serialize(dropped, b.signal, b.draft)).toBe('"src/"')
    expect(b.write).toHaveBeenCalledExactlyOnceWith(b.draft.sessionId, '/project/src', 'directory')
    expect(await b.codec.serialize(dropped, b.signal)).toBe(dropped)
    expect(await b.codec.serialize(dropped, b.signal, session)).toBe(dropped)
    const ref = '@[example](dsh-session:Zml4dHVyZQ==)'
    expect(await b.codec.serialize(ref, b.signal, b.draft)).toBe(ref)
    expect(b.write).toHaveBeenCalledTimes(1)
  })

  it.each(['a b.ts', '中文.ts', 'a"b.ts'])('copies %s as the same plain text that a direct send uses', async (name) => {
    const b = await localReferences('/project/' + name)
    const chip = await b.select()
    const direct = await b.codec.serialize(chip.ref, b.signal, b.draft)
    expect(direct).toBe('"' + name.replace(/"/gu, '\\"') + '"')
    expect(chip.clipboardText).toBe(direct)
    expect(b.codec.clipboardText(chip.ref, b.draft)).toBe(direct)
    const sink = vi.fn(async (_text: string) => ({ kind: 'success' as const }))
    const pasted = new SessionInputShell({
      actx: new Context(), defaultSink: sink,
      commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    })
    onTestFinished(() => { pasted.dispose() })
    b.change('/other')
    pasted.paste(chip.clipboardText)
    pasted.submit()
    await vi.waitFor(() => { expect(sink.mock.calls[0]?.[0]).toBe(direct) })
    expect(await b.codec.serialize(chip.ref, b.signal, b.draft)).not.toBe(direct)
    expect(chip.clipboardText).toBe(direct)
  })

  it('propagates the source error instead of falling through to host completion', async () => {
    const b = await localReferences('/project/item')
    b.list.mockRejectedValueOnce(new Error('lookup failed'))
    await expect(b.select()).rejects.toThrow('lookup failed')
    expect(b.remote).not.toHaveBeenCalled()
  })
})
