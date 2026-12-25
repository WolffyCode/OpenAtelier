/**
 * A reclaude that goes by `--org` alone, as the real one does: a folder it is given in a variable changes nothing. The real
 * one is never started by a test, whatever for: it would act on the account of whoever runs it.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, vi } from 'vitest'

/** It takes nothing but what the real one is to be started with; anything else is noted, and fails the test. */
const script = `#!/bin/sh
echo "$*" >> "$HOME/calls"
stray() { echo "$*" >> "$HOME/strays"; echo "not a way to start it" >&2; exit 64; }
case "$*" in
  'status --check --json')
    if [ -f "$HOME/slow" ]; then exec sleep 60; fi
    cat "$HOME/status"; exit "$(cat "$HOME/status-exit")" ;;
  --help) cat "$HOME/help"; exit ;;
  "login --org $3") rm -f "$HOME/signed-out"; exit ;;
  "--org $2 cli "*) ;;
  *) stray "$*" ;;
esac
code=$2
folder=$(cat "$HOME/folders/$code" 2>/dev/null) || exit 1
shift 3
case "$*" in
  --version) echo '2.1.360 (Claude Code)' ;;
  'auth status')
    if [ -f "$HOME/broken" ]; then printf '{"loggedIn": tr'; exit 1; fi
    if [ -f "$HOME/signed-out" ]; then echo '{"loggedIn": false}'; exit 1; fi
    echo "{\\"loggedIn\\": true, \\"configDirectory\\": \\"$folder\\"}" ;;
  *) stray "--org $code cli $*" ;;
esac
`

/** An organization reclaude has. */
export interface Binding {
  readonly org_id: string | number
  readonly device_id: string
  readonly revoked?: boolean
}

/** What the reclaude of a home says. */
export interface FakeReclaude {
  readonly home: string
  readonly command: string
  /** @returns what it was started with so far, one line each. */
  readonly calls: () => string[]
  /** @returns what it was started with that the real one is not to be started with. */
  readonly strays: () => string[]
  /** @param bindings - the organizations it has from now on. */
  readonly has: (bindings: readonly Binding[]) => void
  /**
   * @param name - a folder among its accounts.
   * @param code - the organization that is kept there.
   * @returns the folder of Claude Code's files, from `~/`.
   */
  readonly keeps: (name: string, code: string) => string
  /** @param text - what it answers from now on when it is asked for its organizations. */
  readonly says: (text: string) => void
  /** It does not answer any more when it is asked for its organizations. */
  readonly hangs: () => void
  /** It ends in the middle of every answer from now on. */
  readonly breaksOff: () => void
  /** Nobody is signed in to its organizations until `login` was run. */
  readonly signsOut: () => void
  /** It is one from before there were organizations. */
  readonly isOld: () => void
}

/** @returns A home of its own, for the time of the test, with a reclaude in it. */
export function fakeReclaude(): FakeReclaude {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oa-reclaude-')))
  vi.stubEnv('HOME', home)
  onTestFinished(() => {
    vi.unstubAllEnvs()
    const strays = reclaude.strays()
    // One that was stopped may still be leaving a note while the folder goes.
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    if (strays.length > 0) throw new Error(`reclaude was started in a way it is not to be: ${strays.join('; ')}`)
  })
  const reclaude = reclaudeIn(home)
  return reclaude
}

/**
 * @param home - the home directory of whatever starts it.
 * @returns a reclaude in it.
 */
export function reclaudeIn(home: string): FakeReclaude {
  const read = (name: string) => readFileSync(join(home, name), 'utf8').split('\n').filter(line => line !== '')
  const command = join(home, 'reclaude')
  const write = (name: string, text: string) => { writeFileSync(join(home, name), text) }
  mkdirSync(join(home, 'folders'))
  write('reclaude', script)
  chmodSync(command, 0o755)
  write('calls', '')
  write('strays', '')
  write('status', '')
  write('status-exit', '0')
  write('help', 'Usage: reclaude [--org <code>] cli')
  return {
    home, command,
    calls: () => read('calls'),
    strays: () => read('strays'),
    has: (bindings) => { write('status', `checking\n${JSON.stringify({ claude: { bindings } })}\n`) },
    keeps: (name, code) => {
      const directory = join('.rec', 'claude', 'accounts', name, 'config')
      mkdirSync(join(home, directory), { recursive: true })
      write(join('folders', code), join(home, directory))
      return `~/${directory}`
    },
    says: (text) => { write('status', text) },
    hangs: () => { write('slow', '') },
    breaksOff: () => {
      write('status', '{"claude":{"bindings":[{"org_id":')
      write('status-exit', '1')
      write('broken', '')
    },
    signsOut: () => { write('signed-out', '') },
    isOld: () => {
      write('status', 'unknown command: status')
      write('status-exit', '1')
      write('help', 'Usage: reclaude [options]')
    },
  }
}
