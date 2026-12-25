/** Check deployment layers before any plugin runs. */
import { resolve } from 'node:path'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { disabledDesktopRows } from '../../../../../apps/desktop-host/src/desktop-bundles.ts'
import { expect, it } from 'vitest'

import { additions, disabled, disabledForAgent, hostAdditions, required } from './roster.ts'

it.each(['desktop', 'web'])('composes the %s canvas roster without activating packages', (profile) => {
  const read = (file: string) => loadOverlayPatches(profile, resolve(file))
  const layers = [read('packages/bundle/base/cordis.patch.yml'), read('packages/bundle/web-app/cordis.patch.yml')]
  if (profile === 'desktop') layers.push(read('apps/desktop-host/cordis.patch.yml'))
  const original = composeEntries(layers)
  const warnings: string[] = []
  const rows = composeEntries([...layers, read('apps/desktop-host/openatelier.patch.yml')], message => warnings.push(message))
  expect(warnings).toEqual(profile === 'desktop' ? [] : ['patch: entry "remote-config" not found'])
  const byId = new Map(rows.map(row => [row.id, row]))
  expect(byId.size).toBe(rows.length)
  expect(rows).toHaveLength(original.length + additions.length + hostAdditions.length + 1)
  expect(rows.some(row => row.name?.includes('liveshare') || row.id?.includes('liveshare'))).toBe(false)
  for (const id of [...disabled, ...disabledForAgent]) expect(byId.get(id)?.disabled, id).toBe(true)
  for (const entry of [...additions, ...hostAdditions]) expect(byId.get(entry.id)).toMatchObject(entry)
  const overridden = new Set([...disabledDesktopRows, ...disabled, ...disabledForAgent])
  for (const row of original) {
    if (!overridden.has(row.id ?? '')) expect(byId.get(row.id)?.disabled, row.id).toEqual(row.disabled)
  }
  // New conversations start with full access; the presets themselves stay as they are upstream.
  const permission = original.find(row => row.id === 'permission')?.config as object
  expect(byId.get('permission')?.config).toEqual({ ...permission, defaultPreset: 'danger-full-access' })
  expect(rows.filter(row => row.name?.includes('feedback'))).toEqual([])
  expect(byId.get('ui-workspace')?.config).toMatchObject({ hostNavigation: true })
  expect(byId.get('ui-sidebar-right')?.config).toMatchObject({ hostPageCommands: true })
  const config: unknown = byId.get('modules')?.config
  // Vitest types its matchers as any; held as unknown it stays a matcher without an assertion.
  const holdsRequired: unknown = expect.arrayContaining(required)
  expect(config).toMatchObject({ requiredClientEntries: holdsRequired })
  expect(config).toHaveProperty('requiredClientEntries.length', required.length)
  for (const name of required) {
    expect(rows.filter(row => row.name === name && !row.disabled), name).toHaveLength(1)
  }
})
