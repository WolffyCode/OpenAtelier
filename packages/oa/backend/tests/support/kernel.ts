/** A real application kernel isolated by the caller's private root and synthetic command environment. */
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ProviderOverride } from '@openatelier/backend-contract'
import { startKernel, type Config } from '../../src/kernel/index.ts'
import { ChannelFiles } from '../../src/kernel/storage.ts'

interface TestInstallation {
  root: string
  environment: NodeJS.ProcessEnv
  providers: Record<string, ProviderOverride>
}

/**
 * @param input Private test data root, isolated login environment and initial provider overrides.
 * @returns A kernel starting immediately, its directory port and a stop that awaits actual daemon exit.
 */
export function startTestKernel({ root, environment, providers }: TestInstallation) {
  const channel = 'alpha'
  const marker = join(root, 'oa-root.json')
  if (!existsSync(marker)) {
    writeFileSync(marker, JSON.stringify({ formatVersion: 1, channel }), { mode: 0o600, flag: 'wx' })
  }
  const installationId = 'fixture'
  const files = new ChannelFiles({ root, channel, installationId })
  files.configure(providers)
  const ctx = new Context()
  let activity: Parameters<NonNullable<Config['desktop']>['register']>[0]
  const kernel = startKernel(ctx, {
    installationId,
    environment: { ...environment, OA_DATA_ROOT: root, OA_CHANNEL: channel },
    desktop: {
      register(source) {
        activity = source
        return () => { /* Only this context owns the source. */ }
      },
    },
  })
  return {
    kernel, borrowed: ctx.oaBorrowedKernel,
    stop: async () => {
      try {
        await activity.stop('quit', Infinity, new AbortController().signal)
      } finally {
        await ctx.fiber.dispose()
      }
    },
  }
}
