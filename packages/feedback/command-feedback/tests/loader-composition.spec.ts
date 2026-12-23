import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import * as CommandFeedback from '@deepseek-ai/dsh-command-feedback'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

it('boots from cordis.yml and records feedback without model-visible output', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-command-feedback-loader-'))
  const configPath = join(root, 'cordis.yml')
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionDataService],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-session-store', SessionStore],
    ['@deepseek-ai/dsh-command-feedback', CommandFeedback],
  ])
  await writeFile(configPath, [...modules.keys()].map(name => `- name: '${name}'\n`).join(''))

  context = new Context()
  context.baseUrl = pathToFileURL(root).href + '/'
  await context.plugin(Loader)
  context.loader.builtins.include = Include
  context.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof context.loader.internal>
  await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await context.loader.await()

  const session = await createLiveSession(context, { id: brandString<SessionId>('feedback-loader') })
  await expect(context.sessionFeedback.record({ sessionId: session.id, text: 'the diff view is unreadable' }))
    .resolves.toEqual({ ok: true, value: { recorded: true } })
  expect(session.snapshotEvents().map(({ type, data }) => [type, data]))
    .toEqual([['feedback/record', { text: 'the diff view is unreadable' }]])
  expect(session.deriveMessages()).toEqual([])
  expect(session.surface.nodes).toEqual([])
})
