/** The source Web application owns its installation independently of the user's plugins. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  initProfile, loadProfileDirectory, readProfileManifest, resolveProfileDir, writeProfileBundles, type Profile,
} from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'

const installation = join(import.meta.dirname, 'package.json')
const deployment = '@openatelier/web-deployment'
const retired = '@openatelier/test-deployment'
const web = PROFILE_TEMPLATES.web!.bundles

/**
 * Initialize or upgrade the OpenAtelier Web profile before loading any plugins.
 * @param home - Application-owned Harness home.
 * @returns Profile and installation used both at startup and during reloads.
 */
export function webProfile(home: string) {
  const dir = resolveProfileDir('web', home)
  initProfile(dir, [...web, deployment])
  const manifest = readProfileManifest('dsh', dir)
  const selected = manifest.dsh?.profile?.bundles ?? []
  const bundles = selected.filter(name => name !== retired && name !== deployment)
  const index = bundles.findLastIndex(name => web.includes(name)) + 1
  bundles.splice(index, 0, deployment)
  if (selected.length !== bundles.length || selected.some((name, i) => name !== bundles[i])) {
    writeProfileBundles(dir, manifest, bundles)
  }
  return { profile: loadProfileDirectory('dsh', dir, installation), installAnchor: installation }
}

/**
 * Reject a partial composition before it can replace a working canvas.
 * @param profile - Candidate layers at startup or after a plugin operation.
 */
export function validateWebBundles(profile: Profile): void {
  for (const name of [...web, deployment]) {
    assert.ok(profile.layers.some(layer => layer.packageName === name), 'OpenAtelier Web requires ' + name)
  }
}
