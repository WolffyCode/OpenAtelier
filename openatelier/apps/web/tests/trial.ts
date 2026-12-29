/**
 * Run the real application with a temporary home, for trying it in a browser:
 * `node openatelier/apps/web/tests/trial.ts` from the repository root after a build.
 * It prints the login address instead of opening a browser. Ctrl+C quits the application and deletes the home.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { alive, guardClient, waitForEmpty } from '@openatelier/backend-core-guard'
import { openApplication } from '../src/application.ts'
import { deployment } from './deployment.ts'

const root = realpathSync(mkdtempSync('/tmp/oa-trial-'))
process.env.HOME = root + '/home'
mkdirSync(process.env.HOME)
const { dataRoot, file } = deployment(root, 'claude')
process.env.OA_DATA_ROOT = dataRoot
delete process.env.PASEO_HOME
const interrupted = new Promise<void>((resolve) => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, resolve)
})
// Waiting for a signal does not keep the process alive when its input is closed.
setInterval(() => {}, 60_000)
let empty = true
try {
  const { guard } = await openApplication(file, address => console.info(address))
  console.info('按回车给一个新地址，按 Ctrl+C 退出')
  process.stdin.on('data', () => { void openApplication(file, address => console.info(address)) })
  await interrupted
  if (alive(guard)) await guardClient(guard.path).quit()
  empty = await waitForEmpty(async () => !alive(guard), 15_000)
} finally {
  if (empty) rmSync(root, { recursive: true, force: true })
  else console.error('没有退干净，留着 ' + root)
}
process.exit()
