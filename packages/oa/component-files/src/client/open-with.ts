/**
 * The programs of the computer that open a file, for 「打开方式」. Files of one extension have the same, so each extension
 * is asked about once; a menu that is open hears of the answer.
 * @module
 */
import type { NativeFileApplication, RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'

/** What is asked of the Host. */
export interface OpenWithPorts {
  readonly applications: (path: string) => Promise<RemoteResult<readonly NativeFileApplication[]>>
  /** Open a file in a program. */
  readonly open: (path: string, application: string) => Promise<void>
}

/** A file's extension, or its name when it has none. */
function kindOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : name
}

/** The programs known so far. */
export class OpenWith {
  private readonly source = new ValueSource<ReadonlyMap<string, readonly NativeFileApplication[]>>(new Map())
  private readonly asked = new Set<string>()
  /** Changes with each answer. */
  readonly answers: HostObservable<unknown> = this.source

  /** @param ports - what is asked of the Host. */
  constructor(private readonly ports: OpenWithPorts) {}

  /**
   * The programs that open a file, the system's choice first.
   * @param path - the file's absolute path.
   * @returns the programs; undefined until the Host has answered.
   */
  applicationsFor(path: string): readonly NativeFileApplication[] | undefined {
    const kind = kindOf(path)
    const known = this.source.getSnapshot().get(kind)
    if (known === undefined && !this.asked.has(kind)) void this.ask(kind, path)
    return known
  }

  /**
   * Open a file in a program.
   * @param path - the file's absolute path.
   * @param application - the program's id.
   */
  async open(path: string, application: string): Promise<void> {
    await this.ports.open(path, application)
  }

  private async ask(kind: string, path: string): Promise<void> {
    this.asked.add(kind)
    let programs: readonly NativeFileApplication[] = []
    try {
      const result = await this.ports.applications(path)
      if (!result.ok) throw result.error
      programs = result.value.toSorted((first, second) => Number(second.default) - Number(first.default))
    } catch (error) {
      // Asked again the next time a menu opens on such a file.
      this.asked.delete(kind)
      console.warn('files: the programs for a file could not be read', kind, error)
    }
    this.source.set(new Map(this.source.getSnapshot()).set(kind, programs))
  }
}
