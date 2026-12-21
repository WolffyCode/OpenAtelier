/**
 * Files of a directory that belongs to no Session: OpenAtelier's canvas names the directory itself as the owner. Only
 * the Remote lookup takes a directory; the scope other Host services ask for stays a Session's.
 */
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-session/directory-place'
import SessionStore from '@deepseek-ai/dsh-session-store'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkspaceFiles, { type WorkspaceFileScope } from '../src/index.ts'
import { failureOf, openWorkspace, signal, type Harness } from './harness.ts'

const CAPS = {
  maxBytes: 1024, maxFileBytes: 1024, maxLines: 100, maxEntries: 100,
  search: { maxResults: 100, maxEntries: 1000, graceMs: 3000, timeoutMs: 30000, stderrMaxBytes: 65536 },
}

const roots: Context[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose())) })

/** The mounted service, its Remote lookup, and the persistence it must not ask about a directory. */
async function mounted() {
  const ctx = new Context()
  roots.push(ctx)
  const stat = vi.fn(async () => undefined)
  ctx.provide('fs', {} as never)
  ctx.provide('sandboxPolicy', { workspaceRoot: '/fallback', resolve: () => ({ workspaceRoot: '/fallback' }) } as never)
  ctx.provide('sessionPersistence', { stat } as never)
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(WorkspaceFiles, CAPS)
  const resolve = async (owner: SessionId) => {
    const lookup = ctx.typert.lookups.get('workspaceFileScope')
    if (lookup === undefined) throw new Error('workspaceFileScope lookup did not register')
    return await lookup.resolve(owner) as WorkspaceFileScope | undefined
  }
  return { ctx, stat, resolve }
}

describe('the owner of a Remote file call', () => {
  it('is rooted at the directory it names, and at the home directory for `~`', async () => {
    const { resolve, stat } = await mounted()
    const project = directoryPlace('/users/me/project')
    const home = directoryPlace(HOME_DIRECTORY)
    await expect(resolve(project)).resolves.toEqual({ sessionId: project, workspaceRoot: '/users/me/project' })
    await expect(resolve(home)).resolves.toEqual({ sessionId: home, workspaceRoot: homedir() })
    expect(stat).not.toHaveBeenCalled()
  })

  it('is refused for a directory that is not absolute', async () => {
    const { resolve } = await mounted()
    for (const directory of ['', 'project', './project', '~/project']) {
      await expect(resolve(directoryPlace(directory))).resolves.toBeUndefined()
    }
  })

  it('is no scope for the other Host services, which take Sessions only', async () => {
    const { ctx } = await mounted()
    await expect(ctx.workspaceFiles.scopeOf(directoryPlace('/users/me/project'))).resolves.toBeUndefined()
    await expect(ctx.workspaceFiles.scopeOf(directoryPlace(HOME_DIRECTORY))).resolves.toBeUndefined()
  })
})

describe('files of a directory that belongs to no Session', () => {
  let harness: Harness
  let scope: WorkspaceFileScope
  beforeEach(async () => {
    harness = await openWorkspace('dsh-workspace-files-directory-')
    // Not the workspace: a directory anywhere on this computer.
    scope = { sessionId: directoryPlace(harness.outside), workspaceRoot: harness.outside }
  })
  afterEach(() => harness.dispose())

  it('lists, reads and describes them, whatever the Session workspace is', async () => {
    await mkdir(join(harness.outside, 'src'))
    await writeFile(join(harness.outside, 'src', 'a.ts'), 'one\ntwo\n', 'utf8')
    const listing = await harness.endpoint().list(scope, harness.outside, signal())
    expect(listing).toEqual({ path: '', entries: [{ name: 'src', type: 'directory' }], truncated: false })
    const page = await harness.endpoint().read(scope, join(harness.outside, 'src', 'a.ts'), {}, signal())
    expect(page).toMatchObject({ text: 'one\ntwo', lines: 2, eof: true })
    const facts = await harness.endpoint().stat(scope, 'src/a.ts', signal())
    expect(facts.bytes).toBe(8)
  })

  it('keeps a listing inside the directory, as it keeps a Session inside its workspace', async () => {
    const refused = { code: 'workspace-file/outside-workspace', details: { path: harness.workspace } }
    await expect(failureOf(harness.endpoint().list(scope, harness.workspace, signal()))).resolves.toEqual(refused)
    await symlink(harness.workspace, join(harness.outside, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
    // A link the directory itself holds is one of its entries.
    await expect(harness.endpoint().list(scope, 'link', signal())).resolves.toMatchObject({ path: 'link' })
  })
})
