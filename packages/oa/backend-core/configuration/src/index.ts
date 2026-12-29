/** Private deployment settings and their public, per-workspace projection. */
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, sep } from 'node:path'
import { BackendError, parseBootstrap, type Bootstrap } from '@openatelier/contracts-backend'
import { parseProviderSelections, type ProviderSelection } from './providers.ts'
import { z } from 'zod'
import { readOverrides } from './source.ts'
import { checkProfileSeparation, requiresSnapshotGuard } from './codex.ts'
import { openDataRoot } from './root.ts'
export { openDataRoot }
export { verifyCodex } from './codex.ts'
export { getLoginEnvironment } from './environment.ts'

/** Trusted startup input. Only provider IDs and model names can be selected for publication. */
export interface LocalConfiguration {
  workspacePath: string
  executablePath: string
  providerSource?: string
  providers: ProviderSelection[]
}

const directory = z.string().refine(value => isAbsolute(value) && !value.includes('\0'))
const settings = z.strictObject({
  workspacePath: directory,
  executablePath: z.string().refine(value => value.split(delimiter).every(isAbsolute)),
  providerSource: directory.optional(),
  providers: z.unknown(),
})

function resolveDirectory(path: string) {
  const canonical = realpathSync(path)
  if (canonical === sep || !lstatSync(canonical).isDirectory()) throw new BackendError('oa:error.invalid')
  return canonical
}

function privateDirectory(path: string) {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
    throw new BackendError('oa:error.forbidden')
  }
}

/**
 * @param input Local application settings, never received over the gateway.
 * @returns Separate deployment settings and in-memory overrides for the runtime. Never log this result.
 */
export function readConfiguration(input: unknown) {
  const result = settings.safeParse(input)
  if (!result.success) throw new BackendError('oa:error.invalid')
  try {
    const options = result.data
    const providers = parseProviderSelections(options.providers)
    const workspacePath = resolveDirectory(options.workspacePath)
    const guarded = requiresSnapshotGuard(providers)
    const dataRoot = openDataRoot((root) => {
      if (root === workspacePath || workspacePath.startsWith(root + sep)) throw new BackendError('oa:error.forbidden')
      if (guarded) checkProfileSeparation(root)
    })
    const executablePath = options.executablePath.split(delimiter).map(resolveDirectory).join(delimiter)
    const overrides = readOverrides(options.providerSource, providers, [workspacePath, dataRoot])
    const home = join(dataRoot, 'home')
    if (lstatSync(home, { throwIfNoEntry: false })) privateDirectory(home)
    const config = { dataRoot, workspacePath, providers, environment: { HOME: home, PATH: executablePath } }
    return { config, overrides }
  } catch (error) {
    if (error instanceof BackendError) throw error
    throw new BackendError('oa:error.invalid')
  }
}

/** Provision the private home only after the backend holds the data-root lock. */
export function prepareHome(config: Configuration) {
  const home = join(config.dataRoot, 'home')
  mkdirSync(home, { mode: 0o700, recursive: true })
  privateDirectory(home)
}

/** Values kept by the backend core for a single application lifetime. */
export type Configuration = ReturnType<typeof readConfiguration>['config']

/**
 * @param config Validated local deployment.
 * @param instanceId Verified identity of the private server.
 * @param workspaceId Native workspace for the configured directory.
 * @returns Only the fields allowed in the bootstrap response.
 */
export function summarize(config: Configuration, instanceId: string, workspaceId: string): Bootstrap {
  return parseBootstrap({
    instanceId, status: 'oa:ready', workspace: { id: workspaceId, cwd: config.workspacePath },
  })
}
