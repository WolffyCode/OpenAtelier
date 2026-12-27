/** What the `oa` program and the backend tell each other. */

/** The content of `run/backend.json` in the data folder, by which `oa` finds the backend that runs. */
export interface BackendAddress {
  /** Path of the local socket that takes an `OaCommand`. */
  readonly socket: string
}

/** One command line, announced before it runs. */
export interface OaCommand {
  /** What follows `oa`. */
  readonly argv: readonly string[]
  readonly cwd: string
  /** The conversation whose agent runs it; left out for a person. */
  readonly agentId?: string
}

/** Who carries out a command. */
export type OaCommandRoute =
  /** The official command line does, with this folder as its `PASEO_HOME`. The folder leads to one connection and is then gone. */
  | { readonly kind: 'forward'; readonly home: string }
  /** The backend did, and this is what to print. */
  | { readonly kind: 'done'; readonly stdout: string; readonly stderr: string; readonly exitCode: number }
