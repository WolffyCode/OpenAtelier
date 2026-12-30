import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BackendError } from '@openatelier/contracts-backend'
import { z } from 'zod'
import { getLoginEnvironment } from './environment.ts'

const locations = z.object({
  HOME: z.string().optional(), CLAUDE_CONFIG_DIR: z.string().optional(), CODEX_HOME: z.string().optional(),
})
const lease = z.object({ login: locations.extend({ source: z.string().optional(), accounts: z.array(locations).optional() }) })
const daemon = z.object({
  agents: z.object({ providers: z.record(z.string(), z.object({
    extends: z.string().optional(), enabled: z.boolean().optional(), env: locations.optional(),
  })) }),
})

function privateRecord(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || file.uid !== process.getuid?.() || file.nlink !== 1 || (file.mode & 0o077)) {
      throw new BackendError('oa:error.forbidden')
    }
    return JSON.parse(readFileSync(fd, 'utf8'))
  } finally { closeSync(fd) }
}

/** A new backend can be serving a daemon started with a different login or source file. Never consult a changed source. */
export async function readProtection(cwd: string, root: string, source?: string, node?: string) {
  const directories = new Set<string>()
  const pictures = new Set<string>()
  const files = new Set<string>()
  function add(env: z.infer<typeof locations>, family?: string) {
    if (!env.HOME) throw new BackendError('oa:error.forbidden')
    const home = resolve(cwd, env.HOME)
    for (const name of ['.paseo', '.rec', '.claude', '.codex']) directories.add(join(home, name))
    if (env.CLAUDE_CONFIG_DIR) directories.add(resolve(cwd, env.CLAUDE_CONFIG_DIR))
    const codex = resolve(cwd, env.CODEX_HOME || join(home, '.codex'))
    directories.add(codex)
    if (family === 'codex') pictures.add(join(codex, 'generated_images'))
  }
  try {
    const { login } = lease.parse(privateRecord(join(root, 'paseo.lock')))
    const { agents } = daemon.parse(privateRecord(join(root, 'paseo/config.json')))
    add(await getLoginEnvironment(node))
    add(login)
    for (const account of login.accounts ?? []) add({ ...login, ...account })
    for (const path of [source, login.source]) if (path) files.add(resolve(path))
    for (const [id, profile] of Object.entries(agents.providers)) {
      if (profile.enabled === false) continue
      const family = profile.extends ?? id
      if (family !== 'claude' && family !== 'codex') continue
      add({ ...login, ...agents.providers[family]?.env, ...profile.env }, family)
    }
    return { directories: [...directories], files: [...files], pictures: [...pictures] }
  } catch {
    throw new BackendError('oa:error.forbidden', '无法核对配置目录，暂时不能读取文件。')
  }
}
