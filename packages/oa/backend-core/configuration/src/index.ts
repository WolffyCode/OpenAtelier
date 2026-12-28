/** Private deployment settings and their public, per-workspace projection. */
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path'
import { BackendError, parseBootstrap, parseProviderSelections, type Bootstrap, type Provider, type ProviderSelection } from '@openatelier/contracts-backend'
import { z } from 'zod'
import { readOverrides } from './source.ts'
import { requiresSnapshotGuard } from './codex.ts'
export { verifyCodex } from './codex.ts'

/** Trusted startup input. Only provider IDs and model names can be selected for publication. */
export interface LocalConfiguration {
  dataRoot: string
  workspacePath: string
  executablePath: string
  providerSource?: string
  providers: ProviderSelection[]
}

const directory = z.string().refine(value => isAbsolute(value) && !value.includes('\0'))
const settings = z.strictObject({
  dataRoot: directory,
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
    const dataRoot = resolveDirectory(options.dataRoot)
    const guarded = requiresSnapshotGuard(providers)
    if (guarded) {
      if (lstatSync(join(dataRoot, 'paseo.lock'), { throwIfNoEntry: false })) throw new BackendError('oa:error.conflict')
      if (dataRoot === process.env.HOME || dataRoot === process.env.CODEX_HOME ||
          dataRoot.split(sep).includes('.codex') || join(dataRoot, 'home') === process.env.HOME ||
          join(dataRoot, 'home', '.codex') === process.env.CODEX_HOME) throw new BackendError('oa:error.forbidden')
    }
    privateDirectory(guarded ? resolve(options.dataRoot) : options.dataRoot)
    if (dataRoot === workspacePath || dataRoot.startsWith(workspacePath + sep) ||
        workspacePath.startsWith(dataRoot + sep) || dataRoot.split(sep).includes('.paseo')) {
      throw new BackendError('oa:error.forbidden')
    }
    const executablePath = options.executablePath.split(delimiter).map(resolveDirectory).join(delimiter)
    const overrides = readOverrides(options.providerSource, providers, [workspacePath, dataRoot])
    const home = join(dataRoot, 'home')
    mkdirSync(home, { mode: 0o700, recursive: true })
    privateDirectory(home)
    const config = { dataRoot, workspacePath, providers, environment: { HOME: home, PATH: executablePath } }
    return { config, overrides }
  } catch (error) {
    if (error instanceof BackendError) throw error
    throw new BackendError('oa:error.invalid')
  }
}

/** Values kept by the backend core for a single application lifetime. */
export type Configuration = ReturnType<typeof readConfiguration>['config']

/**
 * @param config Validated local deployment.
 * @param instanceId Verified identity of the private server.
 * @param workspaceId Native workspace for the configured directory.
 * @param available Providers whose live catalog allows the configured model.
 * @returns Only the fields allowed in the bootstrap response.
 */
export function summarize(config: Configuration, instanceId: string, workspaceId: string,
  available: ReadonlySet<Provider>): Bootstrap {
  return parseBootstrap({
    instanceId, status: 'oa:ready', workspace: { id: workspaceId, cwd: config.workspacePath },
    providers: config.providers.map(({ id, family, model }) => ({ id, family, model, available: available.has(id) })),
  })
}
