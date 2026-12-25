/**
 * Keeps every unit test from starting the `claude`, `codex` or `reclaude` of whoever runs it, which would act on their
 * account. Stand-ins come first in the search path: they do nothing but leave a note, and the test that started one fails,
 * also when it takes the failed command for an answer. A test that needs such a command writes its own and names its path.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach } from 'vitest'

const agentCommands = ['claude', 'codex', 'reclaude']

const folder = mkdtempSync(join(tmpdir(), 'oa-agent-commands-'))
const notes = join(folder, 'started')
process.on('exit', () => { rmSync(folder, { recursive: true, force: true }) })
for (const command of agentCommands) {
  const path = join(folder, command)
  writeFileSync(path, `#!/bin/sh\necho "${command} $*" >> '${notes}'\necho 'A test may not start the ${command} of this computer' >&2\nexit 97\n`)
  chmodSync(path, 0o755)
}
process.env.PATH = [folder, process.env.PATH ?? ''].join(delimiter)

afterEach(() => {
  if (!existsSync(notes)) return
  const started = readFileSync(notes, 'utf8').trim()
  rmSync(notes)
  throw new Error(`A test may not start an agent's command of this computer; it has to bring its own: ${started}`)
})
