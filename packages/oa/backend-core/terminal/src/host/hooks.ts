// Adapted from OpenAtelier 4255987620, packages/subprocess/subprocess-local/src/shell-activity.ts (MIT, see NOTICE).
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, mkdirSync, openSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { basename, join } from 'node:path'
import type { Records } from './records.ts'

function quote(value: string) { return `'${value.replaceAll("'", "'\\''")}'` }

function zsh(pipe: string, dots?: string) {
  return [
    dots === undefined ? 'unset ZDOTDIR' : `ZDOTDIR=${quote(dots)}`,
    '[[ ! -r ${ZDOTDIR:-$HOME}/.zshenv ]] || builtin source "${ZDOTDIR:-$HOME}/.zshenv"',
    'typeset -g __oa_shell=$$',
    '__oa_report() {',
    '  (( ZSH_SUBSHELL == 0 && $$ == __oa_shell )) || return 0',
    `  [[ ! -p ${pipe} ]] || builtin printf '%s:%s\\0' "$1" "$2" 1<> ${pipe}`,
    '  return 0',
    '}',
    '__oa_directory() { __oa_report cwd "$PWD" }',
    '__oa_command() { __oa_report command "${1:-$2}" }',
    'autoload -Uz add-zsh-hook',
    'add-zsh-hook precmd __oa_directory',
    'add-zsh-hook preexec __oa_command',
    '',
  ].join('\n')
}

function bash(pipe: string) {
  return [
    '[[ ! -r ~/.bashrc ]] || builtin source ~/.bashrc',
    'if (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) )); then',
    '  __oa_directory() {',
    '    local result=$?',
    `    [[ ! -p ${pipe} ]] || builtin printf 'cwd:%s\\0' "$PWD" 1<> ${pipe}`,
    '    return "$result"',
    '  }',
    '  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a "* ]]; then PROMPT_COMMAND+=(__oa_directory)',
    '  else PROMPT_COMMAND="${PROMPT_COMMAND}"$\'\\n\'"__oa_directory"; fi',
    `  PS0+=${quote(`$([[ ! -p ${pipe} ]] || builtin printf 'command:%s\\0' "$(builtin fc -ln -1)" 1<> ${pipe})`)}`,
    'fi',
    '',
  ].join('\n')
}

export function prepare(records: Records, id: string, shell: string, env: Record<string, string>) {
  const name = basename(shell)
  if (name !== 'zsh' && name !== 'bash') return { args: ['-il'], env }
  const directory = records.directory(id)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  // Commands may include credentials. A private FIFO keeps the text off disk and separate from PTY output.
  const path = join(directory, randomUUID() + '.fifo')
  execFileSync('/usr/bin/mkfifo', ['-m', '600', path], { env: {}, stdio: 'ignore' })
  const rc = join(directory, name === 'bash' ? 'bashrc' : '.zshenv')
  const source = name === 'bash' ? bash(quote(path)) : zsh(quote(path), env.ZDOTDIR)
  writeFileSync(rc, source, { mode: 0o600 })
  const fd = openSync(path, constants.O_RDWR | constants.O_NONBLOCK)
  const events = new Socket({ fd, readable: true, writable: false })
  events.on('error', () => records.log('终端状态管道读取失败'))
  events.resume()
  if (name === 'bash') return { args: ['--rcfile', rc, '-i'], env, events }
  return { args: ['-il'], env: { ...env, ZDOTDIR: directory }, events }
}

export type Transition = { cwd: string; program: null } | { program: string }

/** Shell paths and commands may contain newlines. Only NUL is unambiguous. */
export function observe(events: Socket, publish: (change: Transition) => void) {
  let pending = ''
  function read(chunk: string) {
    const messages = (pending + chunk).split('\0')
    pending = messages.pop()!
    for (const event of messages) {
      if (event.startsWith('cwd:')) publish({ cwd: event.slice(4), program: null })
      else if (event.startsWith('command:')) publish({ program: event.slice(8).trim() })
    }
  }
  events.setEncoding('utf8')
  events.on('data', read)
  return () => events.off('data', read)
}
