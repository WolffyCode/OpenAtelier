import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { SmokeChannel } from '../scripts/smoke-channel.ts'

async function launch(mode: 'normal' | 'no-switch' | 'no-preload' | 'late-request' | 'late-websocket' | 'socket-file') {
  const home = mkdtempSync(join(tmpdir(), 'desktop-network-'))
  const environment = {
    HOME: home, DSH_HOME: join(home, 'dsh'), DSH_AGENTS_HOME: join(home, 'agents'), OA_DATA_ROOT: join(home, 'data'),
    OA_CHANNEL: 'alpha', OA_DOCUMENTS_DIRECTORY: join(home, 'documents'), DSH_DESKTOP_ACCOUNT_SIGN_IN: 'off',
    ...mode === 'no-switch' ? {} : { DSH_TELEMETRY_DISABLED: '1' },
  }
  const channel = new SmokeChannel(home, environment)
  const preload = new URL('../scripts/smoke-network.mjs', import.meta.url)
  const child = spawn(process.execPath, [
    ...mode === 'no-preload' ? [] : ['--import', preload.href],
    '-e', `process.on('message', message => {
      if (message === 'late-request') {
        try { require('node:net').connect(7897, '127.0.0.1') } catch (error) { process.send(String(error)) }
      }
      if (message === 'late-websocket') {
        const createConnection = () => require('node:net').connect(7897, '127.0.0.1')
        try { require('node:http').get({ host: 'localhost', createConnection }) } catch (error) { process.send(String(error)) }
      }
      if (message === 'socket-file') {
        const path = require('node:path').join(process.env.HOME, 's')
        const server = require('node:http').createServer((_request, response) => response.end('local')).listen(path, () => {
          const createConnection = () => require('node:net').connect(path)
          require('node:http').get({ host: 'localhost', createConnection }, (response) => {
            response.resume().on('end', () => { server.close(); process.send('answered') })
          })
        })
      }
      if (message === 'stop') process.exit(0)
    }); process.send('started')`,
  ], { env: environment, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const exit = once(child, 'exit')
  onTestFinished(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
    rmSync(home, { recursive: true, force: true })
  })
  const receive = channel.attach(child)
  const started = Promise.withResolvers<string>()
  child.on('message', (message) => {
    if (message === 'started') started.resolve(message)
    else receive(message)
  })
  await started.promise
  return { channel, child, exit }
}

it.each(['normal', 'late-request', 'late-websocket', 'socket-file'] as const)('checks each child through exit (%s)', async (mode) => {
  const { channel, child, exit } = await launch(mode)
  await channel.check('http://127.0.0.1:43001/')
  const answered = mode === 'socket-file' ? once(child, 'message') : undefined
  if (mode !== 'normal') child.send(mode)
  await answered
  child.send('stop')
  expect(await exit).toEqual([0, null])
  if (mode === 'normal' || mode === 'socket-file') channel.finish()
  else expect(() => { channel.finish() }).toThrow(/invalid network report|nonzero network audit/)
})

it.each(['no-switch', 'no-preload'] as const)('rejects an incomplete launch (%s)', async (mode) => {
  const { channel } = await launch(mode)
  await expect(channel.check('http://127.0.0.1:43001/')).rejects.toThrow(/invalid network report|missing network preload/)
})
