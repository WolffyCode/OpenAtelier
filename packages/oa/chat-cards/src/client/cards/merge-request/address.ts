/**
 * Which pull request or merge request a command made or acted on. This reads the recorded text, not the programs taken
 * apart, since a description usually comes from a substitution, and such a line is not taken apart.
 */

/** Page of one pull request or merge request, without credentials in its host. */
const PAGE = String.raw`https?:\/\/[^\s"'<>@]+?\/(?:pull|-\/merge_requests)\/[1-9]\d*`
/** Where a command starts: a line, after a separator, or inside `sh -c "…"`, past its variable assignments. */
const START = String.raw`(?:^|[;&|(\n]|\s-l?c\s+["'])\s*(?:\w+=\S*\s+)*`
const TOOL = String.raw`(?:gh(?:\s+(?:-R|--repo)[\s=]\S+)?\s+pr|glab(?:\s+(?:-R|--repo)[\s=]\S+)?\s+mr)\s+`
/** Subcommands on one change request. Lists are left out, since what they print is not what the agent works on. */
const ON_ONE = '(?:view|edit|update|checkout|ready|merge|review|approve|comment|note|checks|close|reopen)'

const CREATE = new RegExp(String.raw`${START}${TOOL}(?:create|new)\b`)
const ADDRESS = new RegExp(String.raw`${START}${TOOL}${ON_ONE}\b(?:\s+["']?(${PAGE})(?![\w-]))?`)
const PUSH = new RegExp(String.raw`${START}git(?:\s+-[Cc]\s+\S+)*\s+push\b`)
/** An address on a line of its own, behind at most the label the tools and `git push` put before it. */
const PRINTED = new RegExp(String.raw`^\s*(?:url:\s*|remote:\s*|View this (?:pull|merge) request on \w+:\s*)?(${PAGE})(?:[/#?]\S*)?\s*$`)
const MEMBER = new RegExp(String.raw`"(?:url|web_url)"\s*:\s*"(${PAGE})"`)

/** Addresses the output gives on lines of their own, up to the `--` line a description starts after. */
function printedAddresses(output: string): string[] {
  const addresses: string[] = []
  for (const line of output.split(/\r?\n/)) {
    if (line === '--') break
    const address = PRINTED.exec(line)?.[1]
    if (address !== undefined) addresses.push(address)
  }
  return addresses
}

/**
 * Find the change request of one finished command.
 * @param command - the command as the agent ran it.
 * @param output - what it printed.
 * @returns the address of the page, or undefined when it is not certain there is one.
 */
export function changeRequestOf(command: string, output: string): string | undefined {
  // The tools print the new page last, below what a push in the same command printed.
  if (CREATE.test(command)) return printedAddresses(output).at(-1)
  const addressed = ADDRESS.exec(command)
  if (addressed !== null) return addressed[1] ?? printedAddresses(output)[0] ?? MEMBER.exec(output)?.[1]
  if (PUSH.test(command)) return printedAddresses(output)[0]
  return undefined
}
