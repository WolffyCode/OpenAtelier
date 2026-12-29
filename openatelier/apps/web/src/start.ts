/** Launch the local macOS browser without exposing a bearer URL in command arguments. */
import { spawnSync } from 'node:child_process'
import { BackendError } from '@openatelier/contracts-backend'
import { openApplication } from './application.ts'

const openBrowser = `
ObjC.import('AppKit')
const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
const address = $.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding)
if (!$.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(address))) throw Error()
`

function launch(address: string) {
  const result = spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', openBrowser], {
    input: address, stdio: ['pipe', 'ignore', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL',
    env: { PATH: '/usr/bin:/bin' },
  })
  if (result.status !== 0) throw new BackendError('oa:error.unavailable')
}

async function main() {
  const file = process.argv[2]
  if (!file || process.argv.length !== 3) throw new BackendError('oa:error.invalid')
  if (process.platform !== 'darwin') throw new BackendError('oa:error.unsupported')
  await openApplication(file, launch)
}

main().catch((error) => {
  console.error('OpenAtelier 没有打开：' + (error as Error).message.replace(/[\r\n]+/gu, ' '))
  process.exitCode = 1
})
