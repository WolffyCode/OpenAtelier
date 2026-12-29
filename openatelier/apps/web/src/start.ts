/** Launch the local macOS browser without exposing a bearer URL in command arguments. */
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { BackendError, publicError } from '@openatelier/contracts-backend'
import { startWeb } from './server.ts'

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

function report(error: unknown) {
  const { code, message } = publicError(error)
  console.error('OpenAtelier', code, message.replace(/[\r\n]+/gu, ' '))
}

async function main() {
  const file = process.argv[2]
  if (!file || process.argv.length !== 3) throw new BackendError('oa:error.invalid')
  if (process.platform !== 'darwin') throw new BackendError('oa:error.unsupported')
  const stop = Promise.withResolvers<void>()
  let stopping = false
  function requestStop() {
    stopping = true
    stop.resolve()
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, requestStop)

  const app = await startWeb(file)
  let terminal: ReturnType<typeof createInterface> | undefined
  try {
    if (stopping) return
    launch(app.issueLaunchUrl())
    console.info('OpenAtelier', app.origin, '· Ctrl+C 退出')
    if (process.stdin.isTTY) {
      terminal = createInterface({ input: process.stdin, terminal: false })
      terminal.on('line', line => {
        if (stopping || line !== '') return
        try {
          launch(app.issueLaunchUrl())
        } catch (error) {
          report(error)
        }
      })
      console.info('登录过期时，在这里按回车重新打开登录页，然后回到原对话点“重新连接”。')
    }
    await stop.promise
  } finally {
    terminal?.close()
    await app.close()
  }
}

main().catch(error => {
  report(error)
  process.exitCode = 1
})
