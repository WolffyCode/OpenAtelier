/** A reclaude that goes by `--org` alone, as the real one does: a folder it is given in a variable changes nothing. */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, vi } from 'vitest'

const script = `#!/bin/sh
echo "$*" >> "$HOME/calls"
case "$1" in
  status) if [ -f "$HOME/slow" ]; then exec sleep 60; fi; cat "$HOME/status"; exit ;;
  --help) cat "$HOME/help"; exit ;;
  --org) ;;
  *) echo "started without an organization" >&2; exit 1 ;;
esac
folder=$(cat "$HOME/folders/$2" 2>/dev/null) || exit 1
shift 3
case "$*" in
  --version) echo '2.1.360 (Claude Code)' ;;
  'auth status') if [ -f "$HOME/signed-out" ]; then echo '{"loggedIn": false}'; exit 1; fi; echo "{\\"loggedIn\\": true, \\"configDirectory\\": \\"$folder\\"}" ;;
  *stream-json*) read -r line; cat "$HOME/models" ;;
esac
`

/** An organization reclaude has. */
export interface Binding {
  readonly org_id: string | number
  readonly device_id: string
  readonly revoked?: boolean
}

/** What a new home has, and what its reclaude says. */
export interface FakeReclaude {
  readonly home: string
  readonly command: string
  /** @returns what it was started with so far, one line each. */
  readonly calls: () => string[]
  /**
   * @param bindings - the organizations it has from now on; undefined for one that does not say.
   */
  readonly has: (bindings: readonly Binding[] | undefined) => void
  /**
   * @param name - a folder among its accounts.
   * @param code - the organization that is kept there.
   * @returns the folder of Claude Code's files, from \`~/\`.
   */
  readonly keeps: (name: string, code: string) => string
  /** It does not answer any more when it is asked for its organizations. */
  readonly hang: () => void
  /** Nobody is signed in to its organizations from now on. */
  readonly signsOut: () => void
  /** @param text - what it prints of its use. */
  readonly explains: (text: string) => void
}

/** @returns A home of its own, for the time of the test, with a reclaude in it. */
export function fakeReclaude(): FakeReclaude {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oa-reclaude-')))
  vi.stubEnv('HOME', home)
  onTestFinished(() => {
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  })
  const command = join(home, 'reclaude')
  const write = (name: string, text: string) => { writeFileSync(join(home, name), text) }
  mkdirSync(join(home, 'folders'))
  write('reclaude', script)
  chmodSync(command, 0o755)
  write('calls', '')
  write('status', 'nothing to say')
  write('help', 'Usage: reclaude [--org <code>] cli')
  write('models', `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', response: { commands: [], models: [
    { value: 'opus', resolvedModel: 'claude-opus-7', displayName: 'Opus 7', description: 'Newer', supportedEffortLevels: ['low', 'high'] },
    { value: 'claude-opus-7', displayName: 'Opus 7' }, { value: 'default', displayName: 'Default' },
  ] } } })}\n`)
  return {
    home, command,
    calls: () => readFileSync(join(home, 'calls'), 'utf8').split('\n').filter(line => line !== ''),
    has: (bindings) => { write('status', bindings === undefined ? 'nothing to say' : `checking\n${JSON.stringify({ claude: { bindings } })}\n`) },
    keeps: (name, code) => {
      const directory = join('.rec', 'claude', 'accounts', name, 'config')
      mkdirSync(join(home, directory), { recursive: true })
      write(join('folders', code), join(home, directory))
      return `~/${directory}`
    },
    hang: () => { write('slow', '') },
    signsOut: () => { write('signed-out', '') },
    explains: (text) => { write('help', text) },
  }
}
