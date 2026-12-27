/** Check the desktop composition before the Loader replaces any active entries. */
import assert from 'node:assert/strict'
import { basename } from 'node:path'
import type { Profile } from '@deepseek-ai/dsh-app-boot'

const desktop = '@deepseek-ai/dsh-desktop-host'
const required = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', desktop]
/** Bundle rows that the shipped desktop layer must explicitly disable. */
export const disabledDesktopRows = Object.freeze([
  'session-log-deepseek', 'ui-settings-session-log', 'plugin-package-inventory-deepseek', 'remote-config',
  'deepseek-account', 'llm-deepseek-account', 'ui-settings-account', 'ui-account-notifications', 'deepseek-chat-import',
  'desktop-product-telemetry', 'product-analytics', 'ui-brand-official',
])

/**
 * Check shipped defaults independently of any user overlays.
 * @param profile - Candidate profile, with parsed files in manifest order.
 * @param telemetryDisabledEnv - Frozen process value recorded by the launcher.
 */
export function validateDesktopBundles(profile: Profile, telemetryDisabledEnv: string | undefined): void {
  assert.ok(telemetryDisabledEnv, 'Desktop requires DSH_TELEMETRY_DISABLED at launch')
  for (const name of required) {
    assert.ok(!profile.skippedBundles.some(bundle => bundle.packageName === name)
      && profile.layers.some(layer => layer.packageName === name), `Desktop requires bundle ${name}`)
  }
  const layer = profile.layers.find(candidate => candidate.packageName === desktop)
  const defaults = layer?.patchFiles?.[1]
  assert.ok(layer?.patchFiles?.[0]?.length && defaults?.length
    && layer.patchPaths.map(path => basename(path)).join(',') === 'cordis.patch.yml,openatelier.patch.yml',
  'Desktop requires both bundled patch files in manifest order')
  for (const id of disabledDesktopRows) {
    assert.equal(defaults.findLast(patch => patch.id === id)?.disabled, true, `Desktop defaults must disable ${id}`)
  }
  const workspace: unknown = defaults.findLast(patch => patch.id === 'workspace-controller')?.config
  assert.ok(workspace && typeof workspace === 'object' && 'productDirectory' in workspace && 'documentsDirectory' in workspace,
    'Desktop defaults require workspace directories')
  assert.ok(defaults.some(patch => patch.insert?.some(row => row.name === '@openatelier/ui-brand' && !row.disabled)),
    'Desktop defaults require @openatelier/ui-brand')
}
