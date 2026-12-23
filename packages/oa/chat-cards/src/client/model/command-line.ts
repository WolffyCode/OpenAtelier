/** Takes a shell line apart as far as it is plain: programs joined by `&&` or `;`, quotes, a leading `cd`. */
import type { CommandLine } from '../../contract.ts'

/** Whatever makes a line more than a list of programs: pipes, redirections, substitutions, blocks, jobs, line breaks. */
const NOT_PLAIN = /[|<>`(){}\n\r]|\$[({A-Za-z_]|(?:^|[^&])&(?:[^&]|$)/u
const WORD = /"((?:[^"\\]|\\.)*)"|'([^']*)'|((?:[^\s"'\\;&]|\\.)+)/gu
const ASSIGNMENT = /^[A-Za-z_]\w*=/u
/** Programs that only start the next word. */
const LAUNCHERS: readonly (readonly string[])[] = [
  ['pnpm', 'exec'], ['pnpm', 'dlx'], ['npm', 'exec'], ['yarn', 'exec'], ['yarn', 'dlx'], ['npx'], ['pnpx'], ['bunx'], ['time'],
]

/** Words that start or end a block; what runs in one cannot be told from the line. */
const KEYWORDS: ReadonlySet<string> = new Set(['for', 'while', 'until', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'case', 'esac', 'function'])

/** Quoted text loses what a quote would have hidden, so an operator inside quotes does not count. */
function withoutQuoted(text: string): string {
  return text.replaceAll(/"(?:[^"\\]|\\.)*"|'[^']*'/gu, quoted => /[$`]/u.test(quoted) && quoted.startsWith('"') ? '`' : '_')
}

function wordsOf(text: string): string[] {
  const words: string[] = []
  let end = -1
  for (const match of text.matchAll(WORD)) {
    const [whole, double, single, bare] = match
    const word = single ?? (double ?? bare ?? '').replaceAll(/\\(.)/gu, '$1')
    // Parts without a space between them are one word, such as `--name="a b"`.
    if (match.index === end) words[words.length - 1] = `${words.at(-1) ?? ''}${word}`
    else words.push(word)
    end = match.index + whole.length
  }
  return words
}

function withoutLauncher(words: readonly string[]): readonly string[] {
  const launcher = LAUNCHERS.find(start => start.every((word, index) => words[index] === word))
  if (launcher === undefined) return words
  const rest = words.slice(launcher.length)
  const program = rest.findIndex(word => !word.startsWith('-'))
  return withoutLauncher(program === -1 ? [] : rest.slice(program))
}

/**
 * Take a shell line apart.
 * @param command - the recorded command.
 * @returns the programs in order, a leading `cd` kept as the directory of the next one; undefined when the line is not plain.
 */
export function readCommandLine(command: string): readonly CommandLine[] | undefined {
  const text = command.trim()
  const bare = withoutQuoted(text)
  if (NOT_PLAIN.test(bare)) return undefined
  const lines: CommandLine[] = []
  let directory: string | undefined
  // Operators inside quotes are gone from `bare`, so splitting is safe only when both texts split alike.
  const parts = text.split(/&&|;/u)
  if (parts.length !== bare.split(/&&|;/u).length) return undefined
  for (const part of parts) {
    const words = wordsOf(part)
    const start = words.findIndex(word => !ASSIGNMENT.test(word))
    const program = withoutLauncher(start === -1 ? [] : words.slice(start))
    const [name, target] = program
    if (name === undefined) continue
    if (KEYWORDS.has(name)) return undefined
    if (name === 'cd' && target !== undefined && program.length === 2) {
      directory = directory === undefined || target.startsWith('/') ? target : `${directory}/${target}`
      continue
    }
    lines.push({ words: program, ...directory === undefined ? {} : { directory } })
  }
  return lines
}

const COLOR_CODES = /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\))/gu

/**
 * Remove colors and other terminal control from printed text.
 * @param text - what a command printed.
 * @returns the text alone.
 */
export function plainOutput(text: string): string {
  return text.replaceAll(COLOR_CODES, '').replaceAll('\r\n', '\n')
}
