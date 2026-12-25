/** Which company or account a model provider stands for: those with the same address are one, whichever CLI uses them. */
import type { CliKind, CliSettings, ModelsSettings, ProviderSettings } from '@openatelier/settings-models/types'
import type { UsageHouse } from '../types.ts'
import type { House } from './ledger.ts'

/** Whose price list goes for an account that is signed in to. */
const makers: Readonly<Record<CliKind, string>> = { claude: 'api.anthropic.com', codex: 'api.openai.com', deepseek: 'api.deepseek.com' }

/** A model provider as calls are recorded and paid for. */
export interface KnownHouse extends House {
  /** Host name of the address whose price list goes for it. */
  readonly host: string
}

function addressOf({ way, address }: Pick<ProviderSettings, 'way' | 'address'>): URL | undefined {
  return way === 'address' && URL.canParse(address) ? new URL(address) : undefined
}

/** An account or a command stands for itself under its CLI, which an address cannot be taken for: it has no slash. */
function accountHouse(cli: string, provider: string): string {
  return `${cli}/${provider}`
}

/** @param house A house.
 * @returns Whether it is an account rather than an address. Those are taken for subscriptions until the user says otherwise.
 */
export function isAccount(house: string): boolean {
  return house.includes('/')
}

/** @param cli A CLI.
 * @param provider One of its providers.
 * @returns What it stands for.
 */
export function houseOf(
  cli: Pick<CliSettings, 'id' | 'kind'>, provider: Pick<ProviderSettings, 'id' | 'name' | 'way' | 'address'>,
): KnownHouse {
  const { id, name, way } = provider
  const address = addressOf(provider)
  if (address) return { cli: cli.id, house: address.host, name, host: address.hostname }
  return { cli: cli.id, house: accountHouse(cli.id, id), name, host: way === 'address' ? '' : makers[cli.kind] }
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
  return { cli, house: accountHouse(cli, name), name, host: '' }
}

/** What is known of a house besides how it is paid for. */
export type HouseLook = Omit<UsageHouse, 'isSubscribed'>

/** @param cli A CLI.
 * @param provider One of its providers.
 * @returns How its house is shown.
 */
export function lookOf(cli: Pick<CliSettings, 'icon'>, provider: ProviderSettings): HouseLook {
  const { name, way, isFixed, command, organization } = provider
  const place = way === 'command' ? command.split('/').at(-1) : organization ?? addressOf(provider)?.host
  return { name, way, isFixed, place: place ?? '', ...cli.icon === undefined ? {} : { icon: cli.icon } }
}

/** @param gone A house no provider stands for any more, as when its CLI was removed.
 * @param cli Its CLI, as far as that is known.
 * @returns How it is shown.
 */
export function lookOfGone({ house, name }: House, cli: Pick<CliSettings, 'icon'> | undefined): HouseLook {
  const icon = cli?.icon === undefined ? {} : { icon: cli.icon }
  // Only the account a CLI comes with has no name of its own.
  if (name === '') return { name, way: 'own', isFixed: true, place: '', ...icon }
  return { name, way: isAccount(house) ? 'command' : 'address', isFixed: false, place: isAccount(house) ? '' : house, ...icon }
}

/** @param gone A house no provider stands for any more.
 * @param cli Its CLI, as far as that is known.
 * @returns Host name of the address whose price list goes for it, empty when that is not known.
 */
export function hostOfGone({ house, name }: House, cli: Pick<CliSettings, 'kind'> | undefined): string {
  if (!isAccount(house)) return new URL(`https://${house}`).hostname
  return name === '' && cli !== undefined ? makers[cli.kind] : ''
}
