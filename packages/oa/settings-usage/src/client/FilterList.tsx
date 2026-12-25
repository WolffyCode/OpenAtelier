/** What a cell of the bar opens: everything there is of a kind, with how much of it was used. @module */
import { cliColor, colorStyle } from '@openatelier/settings-models/client/looks'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import { providerOf, type UsageOption } from '../types.ts'
import type { ListedKind } from './filter.ts'
import type { FilterBarProps } from './FilterBar.tsx'
import css from './Usage.module.css'

/** The list of a cell. */
export interface FilterListProps {
  readonly kind: ListedKind
  readonly search: string
  readonly bar: FilterBarProps
}

function CliPicture({ cli, size, bar: { names } }: { readonly cli: string; readonly size: number; readonly bar: FilterBarProps }) {
  const look = names.cliLook(cli)
  return <span className={css.mark} style={colorStyle(cliColor(look))}><CliMark cliId={look.icon} size={size} /></span>
}

/** Whose a model is, within the CLIs and providers that are picked. */
function ownersOf(model: string, { report: { tree }, wanted: { filter }, names, writing }: FilterBarProps): string {
  const owners = Object.entries(tree).filter(([provider, models]) => models.includes(model)
    && (filter.clis.length === 0 || filter.clis.includes(providerOf(provider).cli))
    && (filter.providers.length === 0 || filter.providers.includes(provider)))
  return writing.list(owners.map(([provider]) => names.providerOfCli(provider)))
}

function Option({ kind, option: { key, tokens }, bar }: Omit<FilterListProps, 'search'> & { readonly option: UsageOption }) {
  const { wanted, model, names, writing, t } = bar
  const owners = kind === 'models' ? ownersOf(key, bar) : undefined
  const name = kind === 'providers' ? names.provider(key) : names.picked(kind, key)
  return <button type="button" className={css.option} role="menuitemcheckbox" aria-checked={wanted.filter[kind].includes(key)} data-key={key}
    onClick={() => { model.toggle(kind, key) }}>
    <i><Icon name="lucide/check" size={11} /></i>
    {kind === 'clis' && <CliPicture cli={key} size={15} bar={bar} />}
    <span><b title={name}>{name}</b>{owners !== undefined && <small title={owners}>{owners}</small>}</span>
    <em data-unused={tokens === 0 ? '' : undefined}>{tokens === 0 ? t('unused') : writing.short(tokens)}</em>
  </button>
}

/**
 * Draw the list. A press picks at once and leaves it open; "all" goes with none of the others.
 * @param props - which kind, what is searched for, and the bar.
 * @returns the list.
 */
export function FilterList({ kind, search, bar }: FilterListProps) {
  const { report, wanted, model, names, t } = bar
  const wordsOf = (key: string): string => kind === 'models' ? `${names.model(key)} ${ownersOf(key, bar)}` : names.picked(kind, key)
  const found = report.options[kind].filter(({ key }) => search === '' || wordsOf(key).toLowerCase().includes(search.toLowerCase()))
  const draw = (option: UsageOption) => <Option key={option.key} kind={kind} option={option} bar={bar} />
  const clis = kind === 'providers' ? [...new Set(found.map(({ key }) => providerOf(key).cli))] : []
  return <div className={css.options}>
    {search === '' && <button type="button" className={css.option} role="menuitemcheckbox" aria-checked={wanted.filter[kind].length === 0}
      onClick={() => { model.pick(kind, []) }}>
      <i><Icon name="lucide/check" size={11} /></i><span><b>{t(`all.${kind}`)}</b></span></button>}
    {found.length === 0 && <p>{t('find.nothing', { query: search })}</p>}
    {kind === 'providers' ? clis.map(cli => <div key={cli} role="group" aria-label={names.cli(cli)}>
      <h6><CliPicture cli={cli} size={13} bar={bar} />{names.cli(cli)}</h6>
      {found.filter(({ key }) => providerOf(key).cli === cli).map(draw)}
    </div>) : found.map(draw)}
  </div>
}
