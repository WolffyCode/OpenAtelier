/** Private deployment settings and their public, per-workspace projection. */
import { lstatSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { BackendError, parseBootstrap, type Bootstrap } from '@openatelier/contracts-backend'
import { z } from 'zod'
import { parseProviderSelections, type ProviderSelection } from './providers.ts'
import { readLaunchSource } from './source.ts'
import { freshLoginEnvironment, getLoginEnvironment } from './environment.ts'
import { readProtection } from './protection.ts'
import { openDataRoot } from './root.ts'
export { channel, openDataRoot, readHostId } from './root.ts'
export { getLoginEnvironment } from './environment.ts'

export interface LocalConfiguration {
  workspacePath: string
  providerSource?: string
  providers?: ProviderSelection[]
}

const directory = z.string().refine(value => isAbsolute(value) && !value.includes('\0'))
const settings = z.strictObject({
  workspacePath: directory, providerSource: directory.optional(), providers: z.unknown().optional(),
})

function builtins(ids: string[]) {
  return { providers: Object.fromEntries(ids.map(id => [id, { enabled: true }])) }
}

/** Validate deployment paths immediately. Resolve login and the provider source separately from opening the application. */
export function readConfiguration(input: unknown) {
  const result = settings.safeParse(input)
  if (!result.success) throw new BackendError('oa:error.invalid')
  const { providerSource } = result.data
  const selected = parseProviderSelections(result.data.providers)
  const workspacePath = resolve(result.data.workspacePath)
  if (workspacePath === sep) throw new BackendError('oa:error.invalid')
  const dataRoot = openDataRoot((root, configured) => {
    if ([root, configured].some(path => workspacePath === path || workspacePath.startsWith(path + sep))) {
      throw new BackendError('oa:error.forbidden')
    }
  })
  async function launch(fresh = false, node?: string) {
    const environment = fresh ? await freshLoginEnvironment(node).catch(() => {
      throw new BackendError('oa:error.unavailable', '无法读取新的登录环境。')
    }) : await getLoginEnvironment(node)
    if (!environment.HOME) throw new BackendError('oa:error.invalid', '登录环境缺少 HOME。')
    if (!providerSource && selected?.every(item => item.id === item.family)) {
      return { environment, agents: builtins(selected.map(item => item.id)) }
    }
    const path = providerSource ?? join(environment.HOME, '.paseo/config.json')
    try {
      return { environment, ...readLaunchSource(path, selected, [workspacePath, dataRoot]) }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') {
        // A dangling config symlink also fails realpath with ENOENT. It is still a configured file.
        if (!providerSource && !selected && !lstatSync(path, { throwIfNoEntry: false })) {
          return { environment, agents: builtins(['claude', 'codex']) }
        }
        throw new BackendError('oa:error.invalid', '找不到提供方来源文件。')
      }
      if (code === 'oa:error.forbidden' || code === 'EACCES') throw new BackendError('oa:error.forbidden', '提供方来源文件权限不安全或无法读取。')
      throw new BackendError('oa:error.invalid', '提供方来源文件格式错误或所选提供方不可用。')
    }
  }
  return { config: {
    dataRoot, workspacePath, launch,
    readProtection: (cwd: string, node?: string) => readProtection(cwd, dataRoot, providerSource, node),
  } }
}

/** Values kept by the backend core for a single application lifetime. */
export type Configuration = ReturnType<typeof readConfiguration>['config']

/**
 * @param instanceId Verified identity of the private server.
 * @param workspace Native workspace or the configured path when it cannot be opened.
 * @returns Only the fields allowed in the bootstrap response.
 */
export function summarize(instanceId: string, workspace: NonNullable<Bootstrap['workspace']> | { defaultDirectory: string }): Bootstrap {
  if ('defaultDirectory' in workspace) {
    return parseBootstrap({ instanceId, status: 'oa:ready', workspace: null, defaultDirectory: workspace.defaultDirectory })
  }
  return parseBootstrap({ instanceId, status: 'oa:ready', workspace })
}
