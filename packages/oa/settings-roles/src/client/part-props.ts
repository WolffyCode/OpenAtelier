/** What every part of these pages is given. @module */
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PictureOf } from '@openatelier/agent-market/client/parts'
import type { RoleId } from '@openatelier/agent-contracts/roles'
import type { DirectoryView, PresetsModel, PresetsView } from './presets-model.ts'
import type { RolesModel, RolesView } from './roles-model.ts'

/** The copy. */
export type Words = TranslateNS<'oaRoles'>

/** The view, the model that takes what the user does, and the copy. */
export interface PartProps {
  readonly view: RolesView
  readonly model: RolesModel
  readonly t: Words
}

/** What a part of the presets' pages is given: the same three, of the presets. */
export interface PresetPartProps {
  readonly view: PresetsView
  readonly model: PresetsModel
  readonly t: Words
}

/** Where a CLI or provider is shown: in a directory, or for all of them. */
export type Place = Pick<DirectoryView, 'path' | 'name'> | undefined

/** Where each role is set, in words. */
export type Places = ReadonlyMap<RoleId, readonly string[]>

/** What a page of a role is given besides its slot's props. */
export interface PageInjected {
  readonly model: RolesModel
  readonly pictureOf: PictureOf
  readonly hooks: { readonly view: HostObservable<RolesView>; readonly places: HostObservable<Places> }
}

/** What a page of the presets is given besides its slot's props. */
export interface PresetsInjected {
  readonly profiles: import('@openatelier/chat-agent-sessions/client/service').ProfilePanel
  readonly model: PresetsModel
  readonly hooks: { readonly view: HostObservable<PresetsView> }
}

/** The props of a page of these settings. */
export type PageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaRoles'> & InjectFace<PageInjected>

/** The props of a page of the presets. */
export type PresetsPageProps = PropsRuntime<'oa.settings.page'> & PropsLocale<'oaRoles'> & InjectFace<PresetsInjected>
