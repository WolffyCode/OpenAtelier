/** The settings page for what every new conversation of a CLI carries: plugins, MCP servers and shared instructions. */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ExtensionState } from '@openatelier/agent-contracts/extensions'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { Failure, useAction } from './action.tsx'
import css from './Extensions.module.css'
import { McpServers } from './McpServers.tsx'
import { Plugins } from './Plugins.tsx'
import type { ExtensionActions } from './store.ts'

/** What the plugin gives the page. */
export interface ExtensionsInjected {
  readonly hooks: {
    readonly extensions: HostObservable<ExtensionState | undefined>
    readonly agents: HostObservable<readonly AgentEntry[]>
    /** Whether {@link pickDirectory} may be asked for. */
    readonly canPick: HostObservable<boolean>
  }
  readonly actions: ExtensionActions
  /** Ask for a directory in the Host's own dialog. */
  readonly pickDirectory: () => Promise<string | null>
}

/** Props of the settings page. */
export type ExtensionsSectionProps = PropsRuntime<'settings.section'> & InjectFace<ExtensionsInjected> & PropsLocale<'oaAgentExtensions'>
/** Copy of the page. */
export type Words = ExtensionsSectionProps['t']

/**
 * Draw the page.
 * @param props - the Host's extensions, its agents and what can be done.
 * @returns the page, or a line while the Host has not answered.
 */
export function ExtensionsSection({ useExtensions, useAgents, useCanPick, actions, pickDirectory, t }: ExtensionsSectionProps) {
  const state = useExtensions(current => current)
  const agents = useAgents(current => current)
  const canPick = useCanPick(current => current)
  useEffect(() => { actions.lookAgain() }, [actions])
  return <section className={css.section} data-oa-extensions="">
    <header>
      <h2 className={css.title}>{t('nav')}</h2>
      <p className={css.intro}>{t('intro')}</p>
    </header>
    {state === undefined && <p className={css.intro}>{t('loading')}</p>}
    {state !== undefined && <>
      <Plugins plugins={state.plugins} agents={agents} actions={actions} pickDirectory={canPick ? pickDirectory : undefined} t={t} />
      <McpServers servers={state.mcpServers} actions={actions} t={t} />
      <Instructions key={state.instructions} saved={state.instructions} actions={actions} t={t} />
    </>}
  </section>
}

function Instructions({ saved, actions, t }: { saved: string; actions: ExtensionActions; t: Words }) {
  const [text, setText] = useState(saved)
  const { run, isBusy, failure } = useAction()
  const save = useCallback(() => { run(() => actions.setInstructions(text)) }, [run, actions, text])
  return <div className={css.group}>
    <h3 className={css.heading}>{t('instructions.title')}</h3>
    <p className={css.intro}>{t('instructions.intro')}</p>
    <textarea className={css.area} rows={4} value={text} aria-label={t('instructions.title')} placeholder={t('instructions.hint')}
      onChange={(event) => { setText(event.target.value) }} />
    <Failure text={failure} />
    <div className={css.actions}>
      <Button size="sm" variant="primary" disabled={isBusy || text === saved} onClick={save}>
        {t('save')}
      </Button>
    </div>
  </div>
}
