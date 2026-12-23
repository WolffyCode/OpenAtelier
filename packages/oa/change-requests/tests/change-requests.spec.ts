/** The service over DSH's own GitHub provider, with a stand-in for `gh` that never reaches a code host. */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import ForgeService from '@deepseek-ai/dsh-experimental-forge'
import * as ForgeGitHub from '@deepseek-ai/dsh-experimental-forge-github'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkRun, pullRequestNode } from '../../../experimental/forge-github/tests/fixtures.ts'
import * as Plugin from '../src/index.ts'
import type { ChangeRequests } from '../src/remote.ts'
import type { ChangeRequestFrame } from '../src/types.ts'

const url = 'https://github.com/octo/demo/pull/218'
const head = 'f'.repeat(40)

let root = ''
let ctx: Context
let reading: AbortController

/** What the stand-in answers status reads with. */
async function stands(overrides: Record<string, unknown> = {}, checks: unknown[] = []): Promise<void> {
  await writeFile(join(root, 'status.json'), JSON.stringify({ data: { r0: { p0: pullRequestNode(218, overrides, checks) } } }))
}

/** Every call of the stand-in, one line of arguments each. */
async function calls(): Promise<string[]> {
  return (await readFile(join(root, 'calls'), 'utf8')).split('\n').filter(line => line !== '')
}

async function mount(ghCommand = join(root, 'gh')): Promise<ChangeRequests> {
  await ctx.plugin(ForgeService)
  await ctx.plugin(ForgeGitHub, { ghCommand })
  await ctx.plugin(Plugin)
  return ctx.oaChangeRequests
}

function follow(service: ChangeRequests): AsyncIterator<ChangeRequestFrame> {
  return service.follow(url, reading.signal)[Symbol.asyncIterator]()
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'oa-change-requests-'))
  const file = join(root, 'gh')
  await writeFile(file, [
    '#!/bin/sh',
    `cd '${root}'`,
    'printf "%s " "$@" | tr "\\n" " " >> calls; echo >> calls',
    'if [ -f signed-out ]; then echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4; fi',
    'case "$*" in',
    `  *pulls/218/merge*sha=${head}*) echo "{}" ;;`,
    '  *pulls/218/merge*) echo "{\\"message\\":\\"Head branch was modified. Review and try the merge again.\\",\\"status\\":\\"409\\"}"; echo "gh: Head branch was modified (HTTP 409)" >&2; exit 1 ;;',
    '  *rerun-failed-jobs*) echo "{}" ;;',
    '  *) cat status.json ;;',
    'esac',
    '',
  ].join('\n'))
  await chmod(file, 0o755)
  ctx = new Context()
  reading = new AbortController()
})

afterEach(async () => {
  reading.abort()
  await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('change requests', () => {
  it('tells how one stands and merges it with the commit the user saw', async () => {
    await stands()
    const service = await mount()
    const frames = follow(service)
    expect((await frames.next()).value).toMatchObject({ kind: 'read', snapshot: { title: 'Change 218', state: 'open', headSha: head } })

    await stands({ state: 'MERGED', closedAt: '2026-12-23T06:00:00Z' })
    await expect(service.merge(url, 'squash', head, reading.signal)).resolves.toEqual({ done: true })
    expect((await calls()).find(call => call.includes('/merge'))).toContain(`merge_method=squash -f sha=${head}`)
    // The merge is followed by a read of its own accord.
    expect((await frames.next()).value).toMatchObject({ kind: 'read', snapshot: { state: 'merged' } })
  })

  it('does not merge commits the user has not seen', async () => {
    await stands()
    const service = await mount()
    await expect(service.merge(url, 'squash', 'a'.repeat(40), reading.signal)).resolves.toMatchObject({ done: false, reason: 'stale' })
  })

  it('reruns the failed checks together', async () => {
    await stands({}, [checkRun('test', 'COMPLETED', 'FAILURE')])
    const service = await mount()
    await expect(service.rerunFailedChecks(url, head, reading.signal)).resolves.toEqual({ done: true })
    expect((await calls()).some(call => call.includes('actions/runs/7/rerun-failed-jobs'))).toBe(true)
  })

  it('says that gh is not installed', async () => {
    const service = await mount(join(root, 'missing'))
    expect((await follow(service).next()).value).toEqual({ kind: 'unread', reason: 'tool-missing' })
    await expect(service.merge(url, 'merge', head, reading.signal)).resolves.toMatchObject({ done: false, reason: 'failed' })
  })

  it('says that nobody is signed in, for a merge too', async () => {
    await writeFile(join(root, 'signed-out'), '')
    const service = await mount()
    expect((await follow(service).next()).value).toEqual({ kind: 'unread', reason: 'unauthenticated' })
    await expect(service.merge(url, 'merge', head, reading.signal)).resolves.toMatchObject({ done: false, reason: 'unauthenticated' })
  })

  it('goes on by itself once a code host serves the address', async () => {
    await stands()
    await ctx.plugin(ForgeService)
    await ctx.plugin(Plugin)
    const service = ctx.oaChangeRequests
    const frames = follow(service)
    expect((await frames.next()).value).toEqual({ kind: 'unread', reason: 'unserved' })
    await expect(service.merge(url, 'merge', head, reading.signal)).resolves.toMatchObject({ done: false, reason: 'unserved' })
    await ctx.plugin(ForgeGitHub, { ghCommand: join(root, 'gh') })
    expect((await frames.next()).value).toMatchObject({ kind: 'read' })
  })

  it('ends its readers when they leave and when it stops', async () => {
    await stands()
    const service = await mount()
    const frames = follow(service)
    await frames.next()
    const waiting = frames.next()
    reading.abort()
    await expect(waiting).resolves.toEqual({ done: true, value: undefined })

    const other = service.follow(url, new AbortController().signal)[Symbol.asyncIterator]()
    await other.next()
    const left = other.next()
    await ctx.fiber.dispose()
    await expect(left).resolves.toMatchObject({ done: true })
  })
})
