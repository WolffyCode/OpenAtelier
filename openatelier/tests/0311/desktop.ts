/** A headless built Desktop profile with a single private test bundle. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi, type TestContext } from 'vitest'
import { DesktopHostProcess, type DesktopHostChannel } from '../../../apps/desktop/src/host-process.ts'
import { prepareDesktopHome } from '../../../apps/desktop/tests/harness.ts'
import { isolation } from './isolation.ts'

const testBundle = 'oa-host-fixture'

/** @param test Owner of the temporary profile.
 * @param script Fixture module installed only in this test profile.
 * @param channels Shell-side IPC observers.
 * @returns The prepared process and the private scratch directory.
 */
export async function desktop(test: TestContext, script: string, channels: DesktopHostChannel[] = []) {
  const { root, env } = isolation(test)
  const launch = join(root, 'launch')
  mkdirSync(launch)
  test.onTestFinished(() => { vi.unstubAllEnvs() })
  const { project, paths, home } = await prepareDesktopHome(launch)
  const plugin = join(paths.profile, 'node_modules', testBundle)
  mkdirSync(plugin, { recursive: true })
  writeFileSync(join(plugin, 'package.json'), JSON.stringify({
    name: testBundle, version: '1.0.0', type: 'module', exports: './index.js', dsh: { bundle: { patch: './bundle.yml' } },
  }))
  writeFileSync(join(plugin, 'index.js'), script)
  writeFileSync(join(plugin, 'bundle.yml'), [
    '- insert:', '    - id: ' + testBundle, '      name: ' + testBundle,
    '      inject: [webServer]', '',
  ].join('\n'))
  const path = join(paths.profile, 'package.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
    dependencies: Record<string, string>; dsh: { profile: { bundles: string[] } }
  }
  manifest.dependencies = { ...manifest.dependencies, [testBundle]: 'file:' + plugin }
  manifest.dsh.profile.bundles.push(testBundle)
  writeFileSync(path, JSON.stringify(manifest))
  writeFileSync(join(paths.profile, 'cordis.patch.yml'), '- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n')
  const host = new DesktopHostProcess(process.execPath, project, paths.profile, {
    channels,
    environment: {
      ...env, DSH_HOME: home, DSH_CLIENT_VERSION: process.env.DSH_CLIENT_VERSION,
      OA_DOCUMENTS_FOLDER: 'OpenAtelier', OA_TEST_ROOT: root, PATH: process.env.PATH,
    },
  })
  test.onTestFinished(async () => { await host.stop() })
  return { root, host }
}
