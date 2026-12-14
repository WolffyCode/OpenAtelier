/** Exercise desktop composition before the active Loader tree is replaced. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  initProfile, loadProfileDirectory, mountRootInclude, PROFILE_PATCH_FILENAME, readProfilePatches, reconcileProfilePatches,
  type ProfileContext,
} from '@deepseek-ai/dsh-app-boot'
import Loader from '../../../vendor/loader/src/index.ts'
import ConfigEditor from '../../../packages/boot/config-editor/src/index.ts'
import SettingsForms from '../../../packages/settings/settings/src/index.ts'
import SystemPrompt, { renderPrompt } from '../../../packages/core/system-prompt/src/index.ts'
import { validateDesktopBundles } from '../src/desktop-bundles.ts'
import { desktopProfileOptions } from '../src/index.ts'

const defaults = readFileSync(new URL('../openatelier.patch.yml', import.meta.url), 'utf8')
const names = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host']

function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-profile-')))
  const dir = join(home, 'profile')
  initProfile(dir, names)
  const installAnchor = join(home, 'package.json')
  writeFileSync(installAnchor, '{"name":"fixture"}')
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  const defaultsPath = join(home, 'node_modules', names[2]!, 'openatelier.patch.yml')
  for (const name of names) {
    const bundle = join(home, 'node_modules', name)
    mkdirSync(bundle, { recursive: true })
    const patch = name === names[2] ? [PROFILE_PATCH_FILENAME, 'openatelier.patch.yml'] : PROFILE_PATCH_FILENAME
    writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch } } }))
    const rows = name === names[0] ? [{ insert: [{ id: 'system-prompt', name: 'cordis:prompt' }] }] : [{ insert: [] }]
    writeFileSync(join(bundle, PROFILE_PATCH_FILENAME), JSON.stringify(rows))
  }
  writeFileSync(defaultsPath, defaults)
  const brand = join(dir, 'node_modules', '@openatelier', 'ui-brand')
  mkdirSync(brand, { recursive: true })
  writeFileSync(join(brand, 'package.json'), JSON.stringify({ name: '@openatelier/ui-brand', type: 'module', exports: './index.js' }))
  writeFileSync(join(brand, 'index.js'), 'export function apply() {}')
  const options = desktopProfileOptions({ profile: loadProfileDirectory('test', dir, installAnchor), installAnchor })
  const profile: ProfileContext = Object.freeze({
    dir, home, cwd: home, name: 'desktop', startedBundles: names, installAnchor, overlayPaths: [],
    patchPath: join(dir, PROFILE_PATCH_FILENAME), includeHarnessIdentity: options.includeHarnessIdentity, telemetryDisabledEnv: '1',
    validateBundles: options.validateBundles,
  })
  return { profile, defaultsPath }
}

it('rejects missing startup policy, missing files and skipped desktop bundles', () => {
  const { profile, defaultsPath } = fixture()
  const candidate = loadProfileDirectory('test', profile.dir, profile.installAnchor)
  expect(profile.includeHarnessIdentity).toBe(false)
  expect(profile.validateBundles).toBe(validateDesktopBundles)
  expect(candidate.layers.at(-1)?.patchPaths[1]).toBe(defaultsPath)
  for (const value of [undefined, '']) expect(() => { validateDesktopBundles(candidate, value) }).toThrow('DSH_TELEMETRY_DISABLED')
  for (const packageName of names) {
    expect(() => { validateDesktopBundles({ ...candidate, skippedBundles: [{ packageName, reason: 'test' }] }, '1') }).toThrow(packageName)
  }
  validateDesktopBundles({ ...candidate, skippedBundles: [{ packageName: 'optional', reason: 'test' }] }, 'false')
  writeFileSync(defaultsPath, defaults.replace('deepseek-account', 'missing'))
  expect(() => readProfilePatches('test', profile)).toThrow('deepseek-account')
  writeFileSync(defaultsPath, '[]')
  expect(() => readProfilePatches('test', profile)).toThrow('both bundled patch files')
})

it.each(['profile', 'home'].flatMap(layer => [true, false].map(desktop => ({ layer, desktop }))))(
  'preserves a $layer persona-only override through save, reload and restart (desktop=$desktop)', async ({ layer, desktop }) => {
    const { profile: original, defaultsPath } = fixture()
    const { includeHarnessIdentity: _desktopPolicy, ...standard } = original
    const profile = desktop ? original : standard
    const target = layer === 'profile' ? profile.patchPath : join(profile.home, PROFILE_PATCH_FILENAME)
    const other = layer === 'profile' ? join(profile.home, PROFILE_PATCH_FILENAME) : profile.patchPath
    const untouched = () => existsSync(other) ? readFileSync(other, 'utf8') : undefined
    const initial = untouched()
    writeFileSync(target, '- id: system-prompt\n  config:\n    personaPrefix: before {{model}}\n')
    for (const restart of [false, true]) {
      const ctx = new Context()
      try {
        ctx.baseUrl = pathToFileURL(profile.home).href + '/'
        ctx.provide('profileContext', profile)
        ctx.provide('sessionProjections', { register: async () => ({}) } as never)
        await ctx.plugin(Loader)
        ctx.loader.builtins.prompt = SystemPrompt
        await ctx.plugin(ConfigEditor)
        await ctx.plugin(SettingsForms)
        const patches = () => readProfilePatches('test', profile)
        await mountRootInclude(ctx, join(profile.dir, 'cordis.yml'), patches())
        await ctx.loader.await()
        ctx.systemPrompt.variable('model', () => 'fake-model')
        const verify = async (expected: string) => {
          const assembly = await ctx.systemPrompt.assemble()
          expect(assembly.sections.some(section => section.name === 'harness:identity')).toBe(!desktop)
          expect(renderPrompt(assembly).includes('powered by DeepSeek Harness')).toBe(!desktop)
          expect(renderPrompt(assembly)).toContain(expected)
          expect(readFileSync(target, 'utf8')).toContain(expected.replace('fake-model', '{{model}}'))
          expect(untouched()).toBe(initial)
        }
        await verify(restart ? 'DSH custom fake-model' : 'before fake-model')
        if (restart) {
          writeFileSync(target, `- id: system-prompt\n  config:\n    includeHarnessIdentity: ${desktop}\n`)
          await reconcileProfilePatches(ctx, patches(), 'test', ['system-prompt'])
          await ctx.loader.await()
          expect((await ctx.systemPrompt.assemble()).sections.map(section => section.name)).not.toContain('harness:identity')
          continue
        }
        await ctx.settings.update('system-prompt', { personaPrefix: 'DSH custom {{model}}' })
        expect(readFileSync(target, 'utf8')).not.toContain('includeHarnessIdentity')
        await verify('DSH custom fake-model')
        await reconcileProfilePatches(ctx, patches(), 'test', ['system-prompt'])
        await ctx.loader.await()
        await verify('DSH custom fake-model')
        const promptEntry = () => [...ctx.loader.entries()].find(entry => entry.options.id === 'system-prompt')
        const active = promptEntry()
        expect(active).toBeDefined()
        writeFileSync(defaultsPath, '[]')
        const reload = async () => reconcileProfilePatches(ctx, patches(), 'test')
        await expect(reload()).rejects.toThrow('both bundled patch files')
        expect(promptEntry()).toBe(active)
        await verify('DSH custom fake-model')
        writeFileSync(defaultsPath, defaults)
      } finally { await ctx.fiber.dispose() }
    }
  })
