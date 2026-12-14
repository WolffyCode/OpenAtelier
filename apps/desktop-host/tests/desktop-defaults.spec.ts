import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { disabledDesktopRows } from '../src/desktop-bundles.ts'

const read = (path: string) => loadOverlayPatches('desktop', resolve(import.meta.dirname, '../../..', path))
const layers = ['packages/bundle/base', 'packages/bundle/web-app', 'apps/desktop-host'].map(dir => read(`${dir}/cordis.patch.yml`))
const defaults = read('apps/desktop-host/openatelier.patch.yml')
const upstream = composeEntries(layers)
const desktop = composeEntries([...layers, defaults])

it('keeps the upstream config keys for every desktop override and the original persona', () => {
  for (const patch of defaults) {
    if (!patch.id) continue
    const original = upstream.find(row => row.id === patch.id)
    const current = desktop.find(row => row.id === patch.id)
    expect(original, patch.id).toBeDefined()
    expect(current, patch.id).toBeDefined()
    const config: unknown = original?.config
    if (!config || typeof config !== 'object') continue
    for (const key of Object.keys(config)) expect(current?.config, patch.id).toHaveProperty(key)
  }
  const prompt = upstream.find(row => row.id === 'system-prompt')
  expect(prompt?.config).toMatchObject({ personaPrefix: 'You are a coding agent powered by the {{model}} model.' })
  expect(desktop.find(row => row.id === 'system-prompt')?.config).toEqual(prompt?.config)
  expect(defaults.some(row => row.id === 'system-prompt')).toBe(false)
})

it('mounts the private client and disables the account, optional reporting and official brand rows', () => {
  for (const id of disabledDesktopRows) expect(desktop.find(row => row.id === id)?.disabled, id).toBe(true)
  expect(desktop.filter(row => row.name === '@openatelier/ui-brand' && !row.disabled)).toHaveLength(1)
  expect(desktop.find(row => row.id === 'workspace-controller')?.config).toHaveProperty('productDirectory')
  expect(desktop.find(row => row.id === 'workspace-controller')?.config).toHaveProperty('documentsDirectory')
})
