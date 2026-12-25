/** What every part of the page of what was used is given. @module */
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UsageQuery, UsageReport } from '../types.ts'
import type { NameProvider, Names } from './names.ts'
import type { UsageModel, UsageView } from './usage-model.ts'
import type { Words, Writing } from './words.ts'

/** The numbers with what they were counted for, how everything is called and written, and what the user does. */
export interface PartProps {
  readonly report: UsageReport
  /** What the numbers were counted for. */
  readonly query: UsageQuery
  readonly model: UsageModel
  readonly names: Names
  readonly writing: Writing
  readonly t: Words
}

/** What a page is given besides its slot's props. */
export interface PageInjected {
  readonly model: UsageModel
  readonly nameProvider: NameProvider
  readonly hooks: { readonly view: HostObservable<UsageView> }
}

/** The props of a page. */
export type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaUsage'> & InjectFace<PageInjected>
