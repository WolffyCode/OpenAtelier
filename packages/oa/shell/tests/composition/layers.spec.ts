/** Check deployment layers before any plugin runs. */
import { resolve } from 'node:path'
import { composeEntries, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { disabledDesktopRows } from '../../../../../apps/desktop-host/src/desktop-bundles.ts'
import { expect, it } from 'vitest'

const disabled = [
  'ui-layout', 'ui-sidebar', 'ui-session-panel', 'ui-jobs', 'ui-sidebar-files',
  'ui-sidebar-documentpreview', 'ui-sidebar-terminal', 'ui-sidebar-browser', 'ui-plugin-manager',
  'ui-schedule', 'client-ui-plugin-recommendations', 'entry-customization',
]
const additions = [
  'hosts', 'shell', 'canvas', 'settings', 'component-chat', 'chat-content-embedded', 'dsh-open-bridge',
].map(name => ({ id: 'oa-' + name, name: '@openatelier/' + name }))
const required = [
  ...['client-modules', 'api-session-controller', 'client-ui-renderer', 'client-ui-session',
    'client-ui-session-status', 'client-ui-chat'].map(name => '@deepseek-ai/dsh-' + name),
  ...additions.map(row => row.name),
]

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
  expect(rows).toHaveLength(original.length + additions.length + 1)
  expect(rows.some(row => row.name?.includes('liveshare') || row.id?.includes('liveshare'))).toBe(false)
  for (const id of disabled) expect(byId.get(id)?.disabled, id).toBe(true)
  for (const entry of additions) expect(byId.get(entry.id)).toMatchObject(entry)
  const overridden = new Set([...disabledDesktopRows, ...disabled])
  for (const row of original) {
    if (!overridden.has(row.id ?? '')) expect(byId.get(row.id)?.disabled, row.id).toEqual(row.disabled)
  }
  expect(byId.get('ui-workspace')?.config).toMatchObject({ hostNavigation: true })
  expect(byId.get('ui-sidebar-right')?.config).toMatchObject({ hostPageCommands: true })
  const config: unknown = byId.get('modules')?.config
  expect(config).toMatchObject({ requiredClientEntries: expect.arrayContaining(required) as unknown })
  expect(config).toHaveProperty('requiredClientEntries.length', required.length)
  for (const name of required) {
    expect(rows.filter(row => row.name === name && !row.disabled), name).toHaveLength(1)
  }
})
