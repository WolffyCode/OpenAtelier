/** A skill, MCP server or plugin a role may carry, with the switch that says whether it does. */
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { Thing } from '@openatelier/agent-market/client/contract'
import { ThingIcon, type PictureOf } from '@openatelier/agent-market/client/parts'
import { SettingsItemSwitch, SettingsItemTextButton } from '@openatelier/settings/client/parts'
import type { PartProps, Words } from './part-props.ts'
import { commandsOf, limitsOf, troubleOf } from './thing-state.ts'
import css from './Roles.module.css'

const ICON = 30

interface RowProps extends Pick<PartProps, 'model' | 't'> {
  readonly thing: Thing
  readonly isCarried: boolean
  /** The role did not carry it as the page was opened. */
  readonly isNew: boolean
  readonly agents: readonly AgentEntry[]
  readonly pictureOf: PictureOf
}

/** What it runs, for a user who is about to let it. */
function Runs({ commands: [first = '', ...others], t }: { readonly commands: readonly string[]; readonly t: Words }) {
  return <p data-tone="warn" title={[first, ...others].join('\n')}>
    {t('thing.runs')}<code>{first}</code>{others.length > 0 && t('thing.runs.more', { count: others.length })}
  </p>
}

/** The line under the name: what is in the way, else what it runs once it was just turned on, else what it is. */
function About({ thing, isCarried, isNew, model, t }: Omit<RowProps, 'agents' | 'pictureOf'>) {
  const trouble = isCarried ? troubleOf(thing, t) : undefined
  const commands = isCarried && isNew ? commandsOf(thing) : []
  if (trouble !== undefined) {
    return <p data-tone={trouble.tone}>
      {trouble.text}<SettingsItemTextButton id={thing.key} run={model.mend}>{trouble.mend}</SettingsItemTextButton>
    </p>
  }
  if (commands.length > 0) return <Runs commands={commands} t={t} />
  return <p title={thing.description}>{thing.description}</p>
}

/**
 * Draw the row. A press anywhere on it turns the switch.
 * @param props - the thing, whether the role carries it and the page's parts.
 * @returns the row.
 */
export function ThingRow({ agents, pictureOf, ...row }: RowProps) {
  const { thing, isCarried, model, t } = row
  const limits = limitsOf(thing, agents, t)
  return <li data-carried={isCarried ? '' : undefined} data-oa-role-thing={thing.key}>
    <ThingIcon thing={thing} pictureOf={pictureOf} size={ICON} />
    <div>
      <h5><b title={thing.title}>{thing.title}</b>{limits !== undefined && <small title={limits}>{limits}</small>}</h5>
      <About {...row} />
    </div>
    <span className={css.turn}><SettingsItemSwitch id={thing.key} turn={model.turn} isOn={isCarried} label={t('carry', { name: thing.title })} /></span>
  </li>
}
