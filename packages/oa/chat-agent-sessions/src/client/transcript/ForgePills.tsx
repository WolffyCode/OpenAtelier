/** A GitHub resource in a draft or above a sent user message. */
import type { PropsLocale, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ForgeBlock } from '@openatelier/agent-contracts/public'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { Icon } from '@openatelier/ui-brand/client/icons'
import css from './ForgePills.module.css'

type Reference = Pick<ForgeBlock, 'url' | 'type' | 'number' | 'title' | 'projectPath'>

function isReference(value: unknown): value is Reference {
  return !!value && typeof value === 'object' && 'type' in value && (value.type === 'forge_issue' || value.type === 'forge_change_request')
    && 'title' in value && typeof value.title === 'string' && 'number' in value && typeof value.number === 'number'
    && 'url' in value && typeof value.url === 'string' && URL.canParse(value.url) && new URL(value.url).protocol === 'https:'
    && (!('projectPath' in value) || typeof value.projectPath === 'string')
}

/**
 * Select the references sent with a user message, independent of what its author typed.
 * @param owner The row's source.
 * @returns References to show, or null to leave the slot to another source.
 */
export function selectForge({ source }: Pick<SlotMap['conversation.chat.user.before']['owner'], 'source'>): readonly Reference[] | null {
  if (!source || typeof source !== 'object' || !('forge' in source) || !Array.isArray(source.forge)) return null
  const items = source.forge.filter(isReference)
  return items.length ? items : null
}

/**
 * Show the type, repository, number and title in the same order in both places.
 * @param props A reference and the localized name of its type.
 * @returns The visible parts of a label.
 */
function ForgeLabel({ item, kind }: { readonly item: Reference; readonly kind: string }) {
  const project = item.projectPath ?? new URL(item.url).pathname.split('/').slice(1, 3).join('/')
  return <>
    <Icon name="lucide/git-fork" size={13} />
    <span className={css.referenceKind}>{kind}</span>
    <span className={css.referenceName}>{project}#{item.number} {item.title}</span>
  </>
}

/**
 * Show the links in the user row's attachment area.
 * @param props The selected references and localized labels.
 * @returns One link per reference.
 */
export function SentForge({ matched, t }: PropsLocale<'oaPills'> & {
  readonly matched: readonly Reference[]
}) {
  return <div className={[V1_TOKENS_CLASS, css.sentReferences].join(' ')} data-oa-sent-forge="">
    {matched.map(item => <a key={item.url} className={css.forge} href={item.url} title={item.url} target="_blank" rel="noopener noreferrer">
      <ForgeLabel item={item} kind={t(item.type === 'forge_issue' ? 'forge.issue' : 'forge.changeRequest')} />
    </a>)}
  </div>
}
