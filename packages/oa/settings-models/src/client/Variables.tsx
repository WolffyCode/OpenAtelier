/** A list of environment variables to fill in. A value that is a secret is not shown again once it is stored. @module */
import { useCallback } from 'react'
import { SettingsTextButton } from '@openatelier/settings/client/parts'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { isSecretName } from '../rules.ts'
import type { ProviderIssue, ProviderVariable } from '../types.ts'
import type { Words } from './part-props.ts'
import css from './Models.module.css'

const NAME_EXAMPLE = 'NAME'

/** The variables. */
export interface VariablesProps {
  readonly variables: readonly ProviderVariable[]
  readonly issues: readonly ProviderIssue[]
  readonly t: Words
  /** They may be left out, which is said with their label. */
  readonly isOptional?: boolean
  /** The first name takes the keyboard as the list appears. */
  readonly startsHere?: boolean
  readonly onChange: (variables: readonly ProviderVariable[]) => void
}

interface RowProps extends Pick<VariablesProps, 'variables' | 't' | 'onChange'> {
  readonly variable: ProviderVariable
  readonly index: number
  readonly isBad: boolean
  readonly startsHere: boolean
}

function VariableRow({ variables, t, onChange, variable: { name, value, isStored }, index, isBad, startsHere }: RowProps) {
  const patch = (change: Partial<ProviderVariable>): void => {
    onChange(variables.map((variable, at) => (at === index ? { ...variable, ...change } : variable)))
  }
  const remove = useCallback((): void => { onChange(variables.toSpliced(index, 1)) }, [onChange, variables, index])
  return <div className={css.variable}>
    <span className={css.cell} data-bad={isBad ? '' : undefined}>
      <input type="text" data-code="" aria-label={t('variable.name')} placeholder={NAME_EXAMPLE} value={name} spellCheck={false} autoComplete="off"
        autoFocus={startsHere} onChange={(event) => { patch({ name: event.target.value }) }} />
    </span>
    <span className={css.cell}>
      <input type={isSecretName(name) && !isStored ? 'password' : 'text'} data-code="" aria-label={t('variable.value')}
        placeholder={t('variable.value')} value={value} spellCheck={false} autoComplete="off"
        onChange={(event) => { patch({ value: isStored ? event.target.value.replace(value, '') : event.target.value, isStored: false }) }} />
    </span>
    <span className={css.remove}><SettingsTextButton aria-label={t('remove.one', { name })} onClick={remove}>{t('remove')}</SettingsTextButton></span>
  </div>
}

/**
 * Draw the variables.
 * @param props - the variables, what is wrong with them, and what changing one does.
 * @returns the list.
 */
export function Variables({ variables, issues, t, isOptional = false, startsHere = false, onChange }: VariablesProps) {
  const issue = issues.find(({ field }) => field === 'variables')
  const add = useCallback((): void => { onChange([...variables, { name: '', value: '', isStored: false }]) }, [onChange, variables])
  return <div className={css.field} data-wide="" role="group" aria-label={t('variables')}>
    <span>{t('variables')}{isOptional && <small>{t('optional')}</small>}</span>
    {variables.map((variable, index) => <VariableRow key={index} variables={variables} t={t} onChange={onChange}
      variable={variable} index={index} isBad={issue?.index === index} startsHere={startsHere && index === 0} />)}
    {issue !== undefined && <p role="alert">{t(`issue.variables.${issue.fault}` as 'issue.variables.malformed')}</p>}
    <SettingsTextButton onClick={add}><Icon name="lucide/plus" size={14} />{t('variable.add')}</SettingsTextButton>
  </div>
}
