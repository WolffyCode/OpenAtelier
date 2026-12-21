/** Start and stop the private agent daemon from the assembled application. */
import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const smoke = resolve(import.meta.dirname, '../../../openatelier/scripts/smoke-paseo-runtime.mjs')
const timeoutMs = 180_000

/**
 * Only the archive shows whether the daemon can start: it runs programs of its own, which cannot read or start anything
 * inside it. The daemon gets a home of its own, no credentials and no proxy.
 * @param root The archived dsh directory.
 * @param executable The application's executable.
 */
export async function smokeDaemon(root: string, executable: string): Promise<void> {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'oa-daemon-')))
  try {
    const { stdout } = await promisify(execFile)(executable, [smoke, root], {
      cwd: home, timeout: timeoutMs,
      env: { HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', ELECTRON_RUN_AS_NODE: '1' },
    })
    process.stdout.write(`desktop runtime: private daemon started and stopped ${stdout}`)
  } catch (error) {
    // The daemon's own log comes with the error, and the message of a failed child leaves it out.
    if (error instanceof Error && 'stderr' in error) process.stderr.write(String(error.stderr))
    throw error
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
