import { join } from 'node:path'
import { recover, Records } from '../src/host/records.ts'
import { openShell } from '../src/host/shell.ts'
import { options } from './helpers.ts'

async function run() {
  const root = process.env.OA_DATA_ROOT!
  await recover(root)
  const records = new Records(root)
  const { terminal } = openShell(records, options(root, 'test'))
  process.send!({ path: records.path, shell: terminal.pid, directory: join(root, 'terminal', 'shell', 'test') })
  process.on('message', (command: string) => terminal.write(command + '\r'))
}

void run()
