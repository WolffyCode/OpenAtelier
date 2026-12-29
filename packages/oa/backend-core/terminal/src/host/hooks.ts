// Adapted from OpenAtelier 4255987620, packages/subprocess/subprocess-local/src/shell-activity.ts (MIT, see NOTICE).
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, mkdirSync, openSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { basename, join } from 'node:path'
import type { Records } from './records.ts'

function quote(value: string) { return `'${value.replaceAll("'", "'\\''")}'` }

// Clears the title a finished program left behind. Printed in-band, so a title set later by the user's own prompt wins.
const clearTitle = "builtin printf '\\e]2;\\a'"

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
    '__oa_directory() {',
    '  emulate -L zsh',
    // Zsh runs a plain precmd function before the array, so it moves into the array, behind this hook.
    // The prompt that finds the order wrong keeps its title: a hook of the user may already have set it.
    '  if [[ -n $functions[precmd] || $precmd_functions[1] != __oa_directory ]]; then',
    '    if (( $+functions[precmd] )); then functions[__oa_precmd]=$functions[precmd]; unfunction precmd; fi',
    '    precmd_functions=(__oa_directory ${functions[__oa_precmd]:+__oa_precmd} ${precmd_functions:#__oa_(directory|precmd)})',
    `  else ${clearTitle}; fi`,
    '  __oa_report cwd "$PWD"',
    '}',
    '__oa_command() { __oa_report command "${1:-$2}" }',
    'autoload -Uz add-zsh-hook',
    'add-zsh-hook precmd __oa_directory',
    'add-zsh-hook preexec __oa_command',
    '',
  ].join('\n')
}

/** Bash ignores --rcfile in a login shell, so this file reads what a login shell would. */
function bash(pipe: string) {
  return [
    '[[ ! -r /etc/profile ]] || builtin source /etc/profile',
    'for __oa_profile in ~/.bash_profile ~/.bash_login ~/.profile; do',
    '  [[ ! -r $__oa_profile ]] || { builtin source "$__oa_profile"; break; }',
    'done',
    'unset __oa_profile',
    'if (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) )); then',
    '  __oa_directory() {',
    '    local result=$?',
    `    ${clearTitle}`,
    `    [[ ! -p ${pipe} ]] || builtin printf 'cwd:%s\\0' "$PWD" 1<> ${pipe}`,
    '    return "$result"',
    '  }',
    '  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a "* ]]; then',
    '    PROMPT_COMMAND=(__oa_directory "${PROMPT_COMMAND[@]}")',
    '  else PROMPT_COMMAND="__oa_directory"$\'\\n\'"$PROMPT_COMMAND"; fi',
    // In PS0 `fc -1` skips the command being started, taking it for fc itself. `history 1` returns it, after its number.
    '  __oa_command() {',
    `    [[ -p ${pipe} ]] || return 0`,
    '    local entry=$(HISTTIMEFORMAT= builtin history 1)',
    `    builtin printf 'command:%s\\0' "\${entry#*[0-9][* ] }" 1<> ${pipe}`,
    '  }',
    "  PS0+='$(__oa_command)'",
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

export type Transition = { cwd: string; program: null } | { program: string | null }

/** Shell paths and commands may contain newlines. Only NUL is unambiguous. */
export function observe(events: Socket, publish: (change: Transition) => void) {
  let pending = ''
  function read(chunk: string) {
    const messages = (pending + chunk).split('\0')
    pending = messages.pop()!
    for (const event of messages) {
      if (event.startsWith('cwd:')) publish({ cwd: event.slice(4), program: null })
      else if (event.startsWith('command:')) publish({ program: event.slice(8).trim() || null })
    }
  }
  events.setEncoding('utf8')
  events.on('data', read)
  return () => events.off('data', read)
}
