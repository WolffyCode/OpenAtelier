/** The plugin manager can rebuild all user modules without owning the canvas. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadProfileDirectory, readProfileManifest, writeProfileManifest } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'
import { validateWebBundles, webProfile } from '../profile.ts'

const deployment = '@openatelier/web-deployment'
const base = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']

function temporaryHome() {
  const home = mkdtempSync(join(tmpdir(), 'web-profile-'))
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  return home
}

it('loads the installed shell without profile modules and refuses a reload without the deployment', () => {
  const { profile, installAnchor } = webProfile(temporaryHome())
  expect(readProfileManifest('dsh', profile.dir).dependencies).toEqual({})
  expect(readProfileManifest('dsh', dirname(installAnchor)).dependencies).toHaveProperty([deployment])
  const reloaded = loadProfileDirectory('dsh', profile.dir, installAnchor)
  validateWebBundles(reloaded)
  const layer = reloaded.layers.find(item => item.packageName === deployment)
  expect(layer?.patches.some(patch => patch.insert?.some(row => row.name === '@openatelier/shell'))).toBe(true)
  expect(() => { validateWebBundles({ ...reloaded, layers: reloaded.layers.filter(item => item !== layer) }) }).toThrow(deployment)
})

it('upgrades a pruned profile once and retains plugin order, disabled dependencies and user settings', () => {
  const home = temporaryHome()
  const dir = join(home, 'profiles/web')
  mkdirSync(dir, { recursive: true })
  const dependencies = { first: '1.0.0', disabled: '1.0.0', last: '1.0.0' }
  const bundles = [...base, '@openatelier/test-deployment', 'first', 'last']
  writeProfileManifest(dir, { dependencies, dsh: { profile: { bundles } } })
  const patch = join(dir, 'cordis.patch.yml')
  const settings = '- id: ui-layout\n  disabled: true\n'
  writeFileSync(patch, settings)
  for (const pass of [1, 2]) {
    validateWebBundles(webProfile(home).profile)
    expect(readProfileManifest('dsh', dir), String(pass)).toEqual({
      dependencies, dsh: { profile: { bundles: [...base, deployment, 'first', 'last'] } },
    })
    expect(readFileSync(patch, 'utf8')).toBe(settings)
  }
})
