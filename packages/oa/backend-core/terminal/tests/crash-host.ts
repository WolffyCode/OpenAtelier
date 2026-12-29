import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Records } from '../src/host/records.ts'
import { openShell } from '../src/host/shell.ts'
import { options } from './helpers.ts'

async function run() {
  const root = process.env.OA_DATA_ROOT!
  const records = await Records.open(root)
  const { terminal, registered, close } = openShell(records, options(root, 'test'))
  await registered
  mkdirSync(records.directory('test'), { recursive: true, mode: 0o700 })
  writeFileSync(join(records.directory('test'), 'helper'), '')
  process.send!({ path: records.path, shell: terminal.pid, directory: join(root, 'terminal', 'shell', 'test') })
  process.on('message', (command: string | { type: 'close' }) => {
    if (typeof command === 'string') terminal.write(command + '\r')
    else void close()
  })
}

void run()
