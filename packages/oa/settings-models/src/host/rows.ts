/** The rows of the composition the settings of the CLIs live in, read and written as the user's own layer. */
import type { Entry } from '@deepseek-ai/cordis-plugin-loader'
import type { ConfigEditor } from '@deepseek-ai/dsh-config-editor'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { isVolatile } from '@deepseek-ai/cosmokit'

/** A row's configuration, as it is written. */
export type RowConfig = Record<string, unknown>

/** One plugin's configuration. A change is stored and applied before the write is over. */
export interface Row {
  /** @returns what is in effect now, without the defaults of the plugin. */
  read(): RowConfig
  /** @returns the same with the defaults of the plugin, empty while it does not run. */
  readWhole(): RowConfig
  /**
   * @param change - derives the next configuration; what it does not know has to stay.
   */
  write(change: (config: RowConfig) => RowConfig): Promise<void>
}

/** The machine code of a CLI whose plugin the composition does not have. */
export const OA_MODELS_NO_ROW = 'OA_MODELS_NO_ROW'

/**
 * Find a plugin's row each time it is needed, since a reload may replace it.
 * @param editor - the profile's configuration.
 * @param plugin - the package name of the plugin.
 * @returns its configuration.
 */
export function rowOf(editor: Pick<ConfigEditor, 'entries' | 'editRow'>, plugin: string): Row {
  const entry = (): Entry => {
    const found = editor.entries().find(({ options }) => options.name === plugin)
    if (found === undefined) throw new HarnessError(`settings-models: ${plugin} is not part of this deployment`, OA_MODELS_NO_ROW)
    return found
  }
  return {
    read: () => structuredClone((entry().options.config ?? {}) as RowConfig),
    readWhole: () => {
      const config = (entry().fiber?.effectiveConfig ?? {}) as RowConfig
      return Object.fromEntries(Object.entries(config).map(([key, value]) => [key, isVolatile(value) ? value.get() : value]))
    },
    write: change => editor.editRow(entry(), config => change(config)),
  }
}
