/** What the CLIs, providers, models, conversations and projects of a report are called. @module */
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { providerNameIn } from '@openatelier/settings-models/client/looks'
import { providerOf, type Dimension, type UsageCli, type UsageHouse, type UsageReport } from '../types.ts'
import type { FilterKind } from './filter.ts'
import type { Words, Writing } from './words.ts'

/** Names a provider of a CLI's own by what the settings call its account. */
export type NameProvider = (house: Pick<UsageHouse, 'way' | 'name'>) => string

/** @param locale - `ctx.locale`. @returns names providers the way the settings of the CLIs do. */
export function providerNames(locale: Pick<LocaleRuntime, 'bind'>): NameProvider {
  return house => providerNameIn(locale, house)
}

/** Names what a report counts. */
export class Names {
  /**
   * @param names - the names the report came with.
   * @param nameProvider - names an account.
   * @param writing - puts them together.
   * @param t - the copy.
   */
  constructor(
    private readonly names: UsageReport['names'], private readonly nameProvider: NameProvider,
    private readonly writing: Writing, private readonly t: Words,
  ) {}

  /** @param id - a CLI. @returns how it is shown. */
  cliLook(id: string): UsageCli {
    return this.names.clis[id] ?? { name: id }
  }

  /** @param id - a CLI. @returns its name. */
  cli(id: string): string {
    return this.cliLook(id).name
  }

  /** @param key - a house. @returns its name, with the CLI for an account that has none of its own. */
  house(key: string): string {
    const house = this.names.houses[key]
    if (house === undefined) return key
    return house.way === 'own' ? this.t('account', { cli: this.cli(providerOf(key).cli), name: this.nameProvider(house) }) : house.name
  }

  /** @param key - a provider under a CLI. @returns the provider's name alone, for under the CLI's. */
  provider(key: string): string {
    const house = this.names.houses[providerOf(key).house]
    return house === undefined ? providerOf(key).house : this.nameProvider(house)
  }

  /** @param key - a provider under a CLI. @returns both names. */
  providerOfCli(key: string): string {
    return this.of([providerOf(key).cli], this.provider(key))
  }

  /** @param clis - CLIs. @param name - the provider they have in common. @returns all their names. */
  of(clis: readonly string[], name: string): string {
    return this.writing.spaced(this.t('of', { owner: this.writing.list(clis.map(cli => this.cli(cli))), name }))
  }

  /** @param id - a model. @returns its name. */
  model(id: string): string {
    return this.names.models[id] ?? id
  }

  /** @param id - a conversation, empty for the deleted ones. @returns its title. */
  conversation(id: string): string {
    if (id === '') return this.t('row.gone')
    return this.names.conversations[id]?.title || this.t('row.untitled')
  }

  /** @param folder - a project, empty for that of the deleted conversations. @returns its last folder. */
  project(folder: string): string {
    if (folder === '') return this.t('row.gone')
    return folder.split('/').findLast(part => part !== '') ?? folder
  }

  /** @param folder - a project. @returns where it is, written short. */
  path(folder: string): string {
    return this.names.projects[folder] ?? folder
  }

  /** @param conversation - a conversation. @returns the name of its project. */
  projectOf(conversation: string): string {
    return this.project(this.names.conversations[conversation]?.cwd ?? '')
  }

  /** @param dimension - what a table is split by. @param key - a row of it. @returns the row's name. */
  row(dimension: Dimension, key: string): string {
    return { cli: () => this.cli(key), house: () => this.house(key), model: () => this.model(key) }[dimension]()
  }

  /** @param kind - a kind of thing to filter by. @param key - one of them. @returns its name in full. */
  picked(kind: FilterKind, key: string): string {
    return {
      clis: () => this.cli(key), providers: () => this.providerOfCli(key), models: () => this.model(key),
      conversations: () => this.conversation(key), projects: () => this.project(key),
    }[kind]()
  }
}
