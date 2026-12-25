/** Which company or account a model provider stands for: those with the same address are one, whichever CLI uses them. */
import type { CliKind, CliSettings, ModelsSettings, ProviderSettings } from '@openatelier/settings-models/types'
import type { House } from './ledger.ts'

/** Whose price list goes for an account that is signed in to. */
const makers: Readonly<Record<CliKind, string>> = { claude: 'api.anthropic.com', codex: 'api.openai.com', deepseek: 'api.deepseek.com' }

/** A model provider as calls are recorded and paid for. */
export interface KnownHouse extends House {
  readonly way: ProviderSettings['way'] | 'gone'
  /** Host name of the address whose price list goes for it. */
  readonly host: string
}

/** @param cli A CLI.
 * @param provider One of its providers.
 * @returns What it stands for.
 */
export function houseOf(cli: Pick<CliSettings, 'id' | 'kind'>, provider: Pick<ProviderSettings, 'id' | 'name' | 'way' | 'address'>): KnownHouse {
  const { id, name, way, address } = provider
  const isAddressed = way === 'address' && URL.canParse(address)
  if (isAddressed) {
    const { host, hostname } = new URL(address)
    return { cli: cli.id, house: host, name, way, host: hostname }
  }
  return { cli: cli.id, house: `${cli.id}/${id}`, name, way, host: way === 'address' ? '' : makers[cli.kind] }
}

/** @param settings The providers of every CLI.
 * @param cli A CLI's id.
 * @param supplierId A provider of it, or undefined when the conversation does not tell.
 * @returns What it stands for. One that is gone is known by its id only.
 */
export function houseFor(settings: ModelsSettings, cli: string, supplierId: string | undefined): KnownHouse {
  const known = settings.clis.find(({ id }) => id === cli)
  const provider = known?.providers.find(({ id }) => id === supplierId)
  if (known !== undefined && provider !== undefined) return houseOf(known, provider)
  const name = supplierId ?? cli
  return { cli, house: `${cli}/${name}`, name, way: 'gone', host: '' }
}
