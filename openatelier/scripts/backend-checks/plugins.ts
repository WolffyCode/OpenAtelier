/** Exercise the actual config writer and both built-in plugin staging paths, without starting a daemon. */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import z from 'zod'
import { ChannelFiles } from '../../../packages/oa/backend/src/kernel/storage.ts'
import { privateSupervisor } from '../../../packages/oa/backend/src/kernel/private-server.ts'
import { desktopIdentity } from '../../../packages/oa/identity/index.mjs'
import { desktopRuntimeFileExclusion, stageWorktreeInclude } from '../../../apps/desktop/scripts/runtime-file-policy.ts'
import { createElectronBuilderConfig } from '../../../apps/desktop/scripts/electron-builder-config.mjs'

const approved = 'worktree-include'
const kernel = 'packages/oa/backend/src/kernel'
const packaging = 'apps/desktop/scripts'
const runtimePolicy = `${packaging}/runtime-file-policy.ts`
const bundled = 'builtin-plugins'
const server = '@getpaseo/server'
const manifest = z.object({ id: z.string() })
const configs = z.object({ plugins: z.record(z.string(), z.unknown()).optional(), pluginsEnabled: z.boolean().optional() })

/** @param file Source making the selection.
 * @param names Built-in identifiers present after filtering.
 * @returns Unapproved, duplicate or absent built-ins.
 */
export function checkPlugins(file: string, names: string[]): string[] {
  if (names.length === 1 && names[0] === approved) return []
  return [`${file}: 随包插件为 [${names.join(', ')}]，请只保留 ${approved}。`]
}

/** The approved plugin is bundled, never a second custom registration under the same name.
 * @param config Freshly written private configuration.
 * @returns Unexpected registrations or an open plugin switch.
 */
export function checkConfig(config: unknown): string[] {
  const parsed = configs.safeParse(config)
  const file = `${kernel}/storage.ts`
  if (!parsed.success) return [`${file}: 请检查生成的 config.json 中的插件配置格式。`]
  const names = Object.keys(parsed.data.plugins ?? {})
  if (names.length === 0 && parsed.data.pluginsEnabled === false) return []
  return [`${file}: 生成的配置登记了 [${names.join(', ')}] 或启用了外部插件，请移除登记并关闭 pluginsEnabled。`]
}

/** @param legacy Whether the legacy supplier registration is still needed before cutover 1.
 * @returns Policy violations in the generated config, web server copy, archive and desktop resources.
 */
export async function checkDeployment(legacy: boolean): Promise<string[]> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-check-')))
  try {
    const channel = 'test'
    writeFileSync(join(root, 'oa-root.json'), JSON.stringify({ channel, formatVersion: 1 }), { mode: 0o600 })
    const files = new ChannelFiles({ root, channel, installationId: 'test' })
    files.configure()
    const issues = checkConfig(JSON.parse(readFileSync(join(files.home, 'config.json'), 'utf8')))
    if (legacy) {
      const file = 'packages/oa/paseo-runtime/src/policy.ts'
      const { privateConfig } = await import(pathToFileURL(resolve(file)).href)
      const { plugins } = configs.parse(privateConfig(files.listen, join(root, 'plugin')))
      for (const name of Object.keys(plugins ?? {})) {
        if (name !== 'openatelier-suppliers') issues.push(`${file}: ${name} 未获批准，请移除。旧提供方插件也须在刀 1 删除。`)
      }
    }

    // Mirror the installed set with manifests only. A second directory must exist even if the upstream roster shrinks.
    const modules = join(root, 'node_modules')
    const installed = join(modules, server)
    const tree = join('dist', 'server', bundled)
    const original = join('packages/oa/backend/node_modules', server, tree)
    const names = readdirSync(original, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
    names.push('not-approved')
    for (const name of names) {
      const directory = join(installed, tree, name)
      mkdirSync(directory, { recursive: true })
      const target = join(directory, 'paseo-plugin.json')
      if (name === 'not-approved') writeFileSync(target, JSON.stringify({ id: name }))
      else copyFileSync(join(original, name, 'paseo-plugin.json'), target)
      const path = [server, 'dist', 'server', bundled, name, 'index.server.ts'].join('/')
      if (!desktopRuntimeFileExclusion(path, { platform: 'darwin', arch: 'arm64' }, '')) {
        issues.push(`${runtimePolicy}: ${name} 会进入应用归档，请排除整个 ${bundled} 目录。`)
      }
    }
    const entry = join(installed, 'dist/server/supervisor.js')
    writeFileSync(entry, '')
    const selection = `${kernel}/private-server.ts`
    try {
      const supervisor = privateSupervisor(entry, 'test', root)
      stageWorktreeInclude(modules, root)
      for (const [file, folder] of [[selection, dirname(supervisor)], [runtimePolicy, root]] as const) {
        const directory = join(folder, bundled)
        const kept = readdirSync(directory)
        issues.push(...checkPlugins(file, kept))
        if (kept.includes(approved)) {
          const data = readFileSync(join(directory, approved, 'paseo-plugin.json'), 'utf8')
          const { id } = manifest.parse(JSON.parse(data))
          if (id !== approved) issues.push(`${file}: ${approved} 的清单声明了 ${id}，请检查插件来源。`)
        }
      }
    } catch (error) {
      throw new Error(`${selection}、${runtimePolicy}: 请检查网页和桌面是否只复制了 ${approved} 及其清单。`, { cause: error })
    }
    const env = { DSH_DESKTOP_UNSIGNED: '1', DSH_DESKTOP_APP_ID: desktopIdentity().appId }
    const { extraResources } = createElectronBuilderConfig(env, 'darwin', 'arm64')
    const plugins = extraResources.filter(({ to }) => to.split('/')[0] === bundled)
    const builder = `${packaging}/electron-builder-config.mjs`
    issues.push(...checkPlugins(builder, plugins.map(({ to }) => to.slice(bundled.length + 1))))
    for (const { from, to } of plugins) {
      if (basename(from) !== approved || basename(dirname(from)) !== bundled) {
        issues.push(`${builder}: ${to} 来源不对，请只打包准备好的 ${approved} 目录。`)
      }
    }
    return issues
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
