/** Private, credential-free test roots for headless process fixtures on macOS. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { TestContext } from 'vitest'

const privateMode = 0o700

/** @param context Vitest context owning cleanup.
 * @returns Isolated Host settings and private fixture locations.
 */
export function isolation(context: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'oa-fixture-'))
  context.onTestFinished(() => {
    // A process a test has just ended may still be leaving a file behind.
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })
  function directory(name: string) {
    const path = join(root, name)
    mkdirSync(path, { recursive: true, mode: privateMode })
    return path
  }
  const documents = directory('documents')
  const env = {
    HOME: directory('home'),
    PATH: directory('bin'),
    TMPDIR: directory('tmp'),
    CLAUDE_CONFIG_DIR: directory('home/.claude'),
    XDG_CACHE_HOME: directory('home/.cache'),
    DSH_HOME: directory('desktop/dsh'),
    DSH_AGENTS_HOME: directory('agents'),
    OA_DATA_ROOT: directory('desktop'),
    OA_DOCUMENTS_DIRECTORY: documents,
    DSH_TELEMETRY_DISABLED: '1',
    DSH_DESKTOP_ACCOUNT_SIGN_IN: 'off',
    PASEO_HOME: join(root, 'desktop', 'paseo'),
  }
  return { root, env, documentsDirectory: documents, decoy: directory('decoy') }
}
