/** The desktop must be able to install the update that repairs a failed startup. */
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { InterruptibleActivityRegistry } from '@deepseek-ai/dsh-workspace/interruptible-activity'
import { afterEach, test, vi, type TestContext } from 'vitest'
import {
  acknowledgesShutdown, installDesktopUpdateTaskControl, stopDesktopInterruptibleWork,
} from '../../../../../apps/desktop-host/src/update-tasks.ts'
import { startKernel } from '../../src/kernel/index.ts'
import * as resources from '../../src/kernel/resources.ts'
import { Instance } from '../../src/kernel/instance.ts'
import { IdentityConflict } from '../../src/kernel/storage.ts'
import { desktop } from './fixture.ts'

const signal = new AbortController().signal
afterEach(() => { vi.restoreAllMocks() })

function host(context: TestContext, error: Error) {
  const { root, channel, installationId, environment } = desktop(context)
  const ctx = new Context()
  context.onTestFinished(() => ctx.fiber.dispose())
  const activities = new InterruptibleActivityRegistry({ warn: vi.fn() })
  ctx.provide('workspaceRegistry', { activities } as never)
  // The current desktop still checks for its runtime registration before inspecting activities.
  ctx.provide('oaPaseoRuntime', {} as never)
  const update = installDesktopUpdateTaskControl(ctx)
  const opening = vi.spyOn(Instance.prototype, 'open').mockRejectedValue(error)
  const running = vi.spyOn(Instance.prototype, 'running')
  const kernel = startKernel(ctx, {
    installationId, environment: { ...environment, OA_DATA_ROOT: root, OA_CHANNEL: channel }, desktop: activities,
  })
  return { ctx, kernel, update, opening, running, activities }
}

test('a failed startup without a supervisor permits desktop inspection, update locking and handoff', async (context) => {
  const { ctx, kernel, update, opening, activities } = host(context, new Error('startup failed'))
  assert.equal(await activities.inspect(signal), 'unknown')
  await assert.rejects(kernel.connect(signal), { code: 'oa/kernel-offline' })
  assert.equal(await update.request('inspect'), false)
  assert.equal(await update.request('lock'), false)
  const stopped = await stopDesktopInterruptibleWork(ctx, 'update', performance.now() + 5_000)
  assert.ok(acknowledgesShutdown('update', stopped))
  assert.equal(opening.mock.calls.length, 3)
})

test('a live or unreadable supervisor after a failed startup keeps the update blocked', async (context) => {
  const { kernel, running, activities, update } = host(context, new Error('handshake failed'))
  await assert.rejects(kernel.connect(signal), { code: 'oa/kernel-offline' })
  running.mockResolvedValue({ pid: 42, uid: 1, hostname: 'fixture', startedAt: new Date().toISOString(), listen: null })
  assert.equal(await activities.inspect(signal), 'unknown')
  assert.equal(await update.request('inspect'), true)
  running.mockRejectedValue(new Error('cannot read lock'))
  assert.equal(await activities.inspect(signal), 'unknown')
  await assert.rejects(update.request('lock'), /unknown/)
})

test('a foreign installation is neither stopped nor counted as our work', async (context) => {
  const { ctx, kernel, running, update } = host(context, new IdentityConflict('foreign'))
  await assert.rejects(kernel.connect(signal), { code: 'oa/kernel-offline' })
  assert.equal(await update.request('lock'), false)
  const stopped = await stopDesktopInterruptibleWork(ctx, 'update', performance.now() + 5_000)
  assert.ok(acknowledgesShutdown('update', stopped))
  assert.equal(running.mock.calls.length, 0)
})

for (const reason of ['dispose', 'replace'] as const) {
  test(`a Host ${reason} cannot confirm application shutdown`, async (context) => {
    const { ctx, running } = host(context, new IdentityConflict('foreign'))
    const result = await stopDesktopInterruptibleWork(ctx, reason, performance.now() + 5_000)
    assert.deepEqual(result, { kind: 'pending', reason: 'unconfirmed' })
    assert.equal(running.mock.calls.length, 0)
  })
}


test('missing server files do not block the update that repairs them when no supervisor is running', async (context) => {
  vi.spyOn(resources, 'serverResources').mockImplementation(() => { throw new Error('missing supervisor file') })
  const { kernel, update, opening } = host(context, new Error('unreachable'))
  await assert.rejects(kernel.connect(signal), { code: 'oa/kernel-offline' })
  assert.equal(opening.mock.calls.length, 0)
  assert.equal(await update.request('inspect'), false)
  assert.equal(await update.request('lock'), false)
})
