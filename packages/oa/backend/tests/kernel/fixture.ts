/** All files and executables live below the test's private root. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'vitest'

/** @param context Test owning the private root.
 * @returns Channel identity and an isolated environment for synthetic commands.
 */
export function desktop(context: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'oa-'))
  context.onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const channel = 'alpha'
  writeFileSync(join(root, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel }), { mode: 0o600 })
  const bin = join(root, 'bin')
  mkdirSync(bin, { mode: 0o700 })
  const environment = { HOME: root, PATH: bin, TMPDIR: root, XDG_RUNTIME_DIR: root, LOGIN_SAMPLE: 'present' }
  return { root, channel, installationId: 'fixture', environment }
}
