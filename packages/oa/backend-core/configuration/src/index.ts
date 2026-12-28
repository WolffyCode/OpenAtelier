/** Private deployment settings and their public, per-workspace projection. */
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, sep } from 'node:path'
import { BackendError, parseBootstrap, type Bootstrap, type Provider } from '@openatelier/contracts-backend'
import { z } from 'zod'

/** Trusted startup input. Only provider IDs and model names can be selected for publication. */
export interface LocalConfiguration {
  dataRoot: string
  workspacePath: string
  executablePath: string
  providers: { id: Provider; model: string | null }[]
}

const directory = z.string().refine(value => isAbsolute(value) && !value.includes('\0'))
const settings = z.strictObject({
  dataRoot: directory,
  workspacePath: directory,
  executablePath: z.string().refine(value => value.split(delimiter).every(isAbsolute)),
  providers: z.array(z.strictObject({
    id: z.enum(['claude', 'codex']),
    model: z.string().max(256).regex(/^[\w][\w.:+/-]*$/u).nullable(),
  })).min(1).max(2).refine(list => new Set(list.map(entry => entry.id)).size === list.length),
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
 * @returns Canonical paths, a private provider home and an explicit list of allowed providers.
 */
export function readConfiguration(input: unknown) {
  const result = settings.safeParse(input)
  if (!result.success) throw new BackendError('oa:error.invalid')
  try {
    const options = result.data
    const workspacePath = resolveDirectory(options.workspacePath)
    const dataRoot = resolveDirectory(options.dataRoot)
    privateDirectory(options.dataRoot)
    if (dataRoot === workspacePath || dataRoot.startsWith(workspacePath + sep) ||
        workspacePath.startsWith(dataRoot + sep) || dataRoot.split(sep).includes('.paseo')) {
      throw new BackendError('oa:error.forbidden')
    }
    const executablePath = options.executablePath.split(delimiter).map(resolveDirectory).join(delimiter)
    const home = join(dataRoot, 'home')
    mkdirSync(home, { mode: 0o700, recursive: true })
    privateDirectory(home)
    return { dataRoot, workspacePath, providers: options.providers, environment: { HOME: home, PATH: executablePath } }
  } catch (error) {
    if (error instanceof BackendError) throw error
    throw new BackendError('oa:error.invalid')
  }
}

/** Values kept by the backend core for a single application lifetime. */
export type Configuration = ReturnType<typeof readConfiguration>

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
    providers: config.providers.map(({ id, model }) => ({ id, model, available: available.has(id) })),
  })
}
