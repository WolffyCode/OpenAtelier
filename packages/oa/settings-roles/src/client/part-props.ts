/** What every part of these pages is given. @module */
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PictureOf } from '@openatelier/agent-market/client/parts'
import type { RolesModel, RolesView } from './roles-model.ts'

/** The copy. */
export type Words = TranslateNS<'oaRoles'>

/** The view, the model that takes what the user does, and the copy. */
export interface PartProps {
  readonly view: RolesView
  readonly model: RolesModel
  readonly t: Words
}

/** What a page is given besides its slot's props. */
export interface PageInjected {
  readonly model: RolesModel
  readonly pictureOf: PictureOf
  readonly hooks: { readonly view: HostObservable<RolesView> }
}

/** The props of a page of these settings. */
export type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaRoles'> & InjectFace<PageInjected>
