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
import * as UiTheme from '../../../packages/client/ui-theme/src/index.ts'
import { offeredPreferences } from '../../../packages/client/ui-theme/src/theme-settings.ts'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import { validateDesktopBundles } from '../src/desktop-bundles.ts'
import { desktopProfileOptions } from '../src/index.ts'

const defaults = readFileSync(new URL('../openatelier.patch.yml', import.meta.url), 'utf8')
const names = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host']

/** The rows the fixture's base bundle inserts. */
const PROMPT_ROWS = [{ id: 'system-prompt', name: 'cordis:prompt' }]

function fixture(baseRows: readonly object[] = PROMPT_ROWS) {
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
    const rows = name === names[0] ? [{ insert: baseRows }] : [{ insert: [] }]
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

it.each(['desktop-product-telemetry', 'product-analytics'])('rejects desktop defaults enabling %s', (id) => {
  const { profile, defaultsPath } = fixture()
  const enabled = defaults.replace(`- id: ${id}\n  disabled: true`, `- id: ${id}\n  disabled: false`)
  expect(enabled).not.toBe(defaults)
  writeFileSync(defaultsPath, enabled)
  expect(() => readProfilePatches('test', profile)).toThrow(id)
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

/** The theme row as the desktop bundles add it; the fixture loads the plugin through a builtin alias. */
const THEME_ROW = { id: 'ui-theme', name: 'cordis:theme' }
const EVERY_PREFERENCE = ['light', 'dark', 'system']
/** The Peer an index render speaks for; the theme listener reads no field of it. */
const PAGE_PEER = { principal: { kind: 'owner' } } as Parameters<WebServer['renderIndex']>[1]

/** A user patch layer shaped like the one Settings wrote on the owner's machine: the theme row's whole config. */
function ownerThemeLayer(preference: string): string {
  return `- id: ui-theme\n  name: "cordis:theme"\n  config:\n    preference: ${preference}\n`
    + '    fontSize: 16\n    codeFontSize: 16\n'
}

/** Boot the desktop composition with the real Loader, ConfigEditor, Settings and ui-theme Host plugin.
 * @param profile Launch context of the fixture profile.
 * @returns The booted context.
 */
async function bootTheme(profile: ProfileContext): Promise<Context> {
  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(profile.home).href + '/'
  ctx.provide('profileContext', profile)
  ctx.provide('sessionProjections', { register: async () => ({}) } as never)
  await ctx.plugin(Loader)
  ctx.loader.builtins.theme = UiTheme
  await ctx.plugin(ConfigEditor)
  await ctx.plugin(SettingsForms)
  await mountRootInclude(ctx, join(profile.dir, 'cordis.yml'), readProfilePatches('test', profile))
  await ctx.loader.await()
  return ctx
}

/** What the three appearance readers see: Settings' base (browser ThemeRuntime, desktop welcome) and the Host boot script. */
function themeReadout(ctx: Context) {
  const descriptor = ctx.settings.describe().find(row => row.ns === 'ui-theme')
  const table: IndexInjection[] = []
  ctx.emit('webserver/index-inject', table, PAGE_PEER)
  const script = table.find(row => row.kind === 'script' && row.text.includes('const preference'))
  const bootPreference = script?.kind === 'script' ? /const preference = "(\w+)"/u.exec(script.text)?.[1] : undefined
  return { offered: offeredPreferences(descriptor?.base), stored: descriptor?.value, bootPreference }
}

it.each(['dark', 'light'])('offers only dark over a user layer that stores the whole theme row (stored %s), through a font save and restart',
  async (preference) => {
    const { profile } = fixture([THEME_ROW])
    writeFileSync(profile.patchPath, ownerThemeLayer(preference))
    for (const restart of [false, true]) {
      const ctx = await bootTheme(profile)
      try {
        const readout = themeReadout(ctx)
        // The user layer replaces the deployment's whole config of the row, so the live value offers all three again.
        expect(readout.stored).toMatchObject({ preference, allowedPreferences: EVERY_PREFERENCE })
        expect(readout.offered).toEqual(['dark'])
        expect(readout.bootPreference).toBe('dark')
        if (!restart) await ctx.settings.mutate('ui-theme', [{ op: 'set', path: ['fontSize'], value: 17 }])
      } finally { await ctx.fiber.dispose() }
    }
    expect(readFileSync(profile.patchPath, 'utf8')).toContain('fontSize: 17')
  })

it('keeps following the deployment after a first theme save copied its offer into the user layer', async () => {
  const { profile, defaultsPath } = fixture([THEME_ROW])
  const first = await bootTheme(profile)
  try {
    await first.settings.mutate('ui-theme', [{ op: 'set', path: ['fontSize'], value: 17 }])
  } finally { await first.fiber.dispose() }
  expect(readFileSync(profile.patchPath, 'utf8')).toMatch(/allowedPreferences:\n\s+- dark\n/u)
  writeFileSync(defaultsPath, defaults.replace('allowedPreferences: [dark]', 'allowedPreferences: [dark, light]'))
  const second = await bootTheme(profile)
  try {
    expect(themeReadout(second).offered).toEqual(['dark', 'light'])
  } finally { await second.fiber.dispose() }
})
