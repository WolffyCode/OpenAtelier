// Adapted from OpenAtelier 4255987620, packages/subprocess/subprocess-local/src/shell-activity.ts (MIT, see NOTICE).
import { mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function quote(value: string) { return `'${value.replaceAll("'", "'\\''")}'` }

export function prepareZsh(directory: string, env: Record<string, string>) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  writeFileSync(join(directory, 'state'), '', { mode: 0o600 })
  writeFileSync(join(directory, '.zshenv'), [
    env.ZDOTDIR === undefined ? 'unset ZDOTDIR' : `ZDOTDIR=${quote(env.ZDOTDIR)}`,
    '[[ ! -r ${ZDOTDIR:-$HOME}/.zshenv ]] || builtin source "${ZDOTDIR:-$HOME}/.zshenv"',
    'typeset -g __oa_shell_pid=$$ __oa_sequence=0',
    '__oa_report() {',
    '  (( ZSH_SUBSHELL == 0 && $$ == __oa_shell_pid )) || return 0',
    '  (( ++__oa_sequence ))',
    `  builtin printf '%s:%s:%s\\n' "$$" "$__oa_sequence" "$1" >| ${quote(join(directory, 'state'))}`,
    '}',
    '__oa_prompt() { __oa_report prompt }',
    '__oa_command() { __oa_report command }',
    'typeset -ga precmd_functions preexec_functions',
    'precmd_functions+=(__oa_prompt)',
    'preexec_functions+=(__oa_command)',
    '',
  ].join('\n'), { mode: 0o600 })
  return { ...env, ZDOTDIR: directory }
}

export function observe(directory: string, pid: number, update: () => void) {
  const path = join(directory, 'state')
  let last = ''
  function changed() {
    const value = readFileSync(path, 'utf8')
    const match = /^(\d+):(\d+):(prompt|command)\n$/.exec(value)
    if (match?.[1] !== String(pid) || value === last) return false
    last = value
    return true
  }
  function read() {
    // The next transition may have happened while ps was reading the previous one.
    while (changed()) update()
  }
  const watcher = watch(path, read)
  read()
  return watcher
}
