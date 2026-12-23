/** Permission restoration across independent hosts sharing a persisted Session. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import PermissionPresetService from '@deepseek-ai/dsh-permission-presets'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { expect, it, onTestFinished } from 'vitest'
import { ApiSessionAgentController } from '../src/agent.ts'
import { installSessionReadTestServices } from './test-remote.ts'

async function withHost(root: string, run: (ctx: Context) => Promise<void>) {
  const ctx = new Context()
  try {
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(Jsonl, { root, compression: 'none' })
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
    await ctx.plugin(AgentLoop, {})
    await ctx.plugin(ApprovalService, { policy: 'ask' })
    ctx.provide('shell', { sandboxMode: 'workspace-write' } as never)
    await ctx.plugin(PermissionPresetService, {
      presets: {
        'read-only': { sandbox: 'read-only', approval: 'ask' },
        'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
        'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
      },
      defaultPreset: 'danger-full-access',
    } as never)
    await installSessionReadTestServices(ctx)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'fixture', model: 'fixture' }) } as never)
    ctx.provide('workspaceRegistry', { isDetached: () => true } as never)
    await run(ctx)
  } finally {
    await ctx.fiber.dispose()
  }
}

const child = SessionId('child')

async function resume(ctx: Context) {
  const result = await new ApiSessionAgentController(ctx).resolveAgent(child)
  if ('error' in result) throw result.error
  return result.agent.session
}

it.each(['read-only', 'workspace-write', 'danger-full-access'] as const)('keeps a released %s sandbox and later user changes', async (mode) => {
  const root = await mkdtemp(join(tmpdir(), 'released-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await withHost(root, async (ctx) => {
    await ctx.agents.create({
      sessionId: child, meta: { cwd: root, origin: 'subagent', parentSession: SessionId('parent') },
      setup: (_scope, agent) => {
        agent.session.append('sandbox/mode', { mode, source: 'delegation' })
        agent.session.append('approval/policy', { policy: 'never', source: 'delegation' })
      },
    })
  })
  await withHost(root, async (ctx) => {
    const session = await resume(ctx)
    expect(ctx.permissionPresets.current(session)).toBe(mode)
    expect(ctx.approval.overrideOf(session)).toBe(mode === 'danger-full-access' ? 'never' : 'ask')
    ctx.permissionPresets.set(session, 'read-only')
  })
  await withHost(root, async (ctx) => {
    expect(ctx.permissionPresets.current(await resume(ctx))).toBe('read-only')
  })
})
