/**
 * The kinds of content a tab opens through its links (S9 联动的类), the one table of them: each is a core scene, with
 * its name and icon; the order matters, a line carrying several takes the colour of the first. Which scene an address
 * is, is said here and nowhere else.
 * @module
 */
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { AddressTarget, CanvasSceneMap, SceneKind } from '../contract.ts'
import type { CanvasLocaleKey } from './locales.ts'

/** One kind of linked content as the panel and the lines show it. */
export interface LinkClass {
  readonly scene: SceneKind
  readonly label: CanvasLocaleKey
  readonly icon: IconName
  /** Its colour: the kind colour of the card it leads to (S6, theme token `--oa-link-line-<类>`). */
  readonly color: string
}

/** Every linked scene, in S9's order. */
export const LINK_CLASSES: readonly LinkClass[] = [
  { scene: 'openatelier.core/code', label: 'link.class.code', icon: 'fileTypes/typeScript', color: 'var(--oa-link-line-code)' },
  { scene: 'openatelier.core/document', label: 'link.class.document', icon: 'fileTypes/markdown', color: 'var(--oa-link-line-doc)' },
  { scene: 'openatelier.core/image', label: 'link.class.image', icon: 'image/fitContent', color: 'var(--oa-link-line-image)' },
  { scene: 'openatelier.core/web', label: 'link.class.web', icon: 'oi/general/web', color: 'var(--oa-link-line-web)' },
  { scene: 'openatelier.core/subagent', label: 'link.class.subagent', icon: 'oi/toolwindows/agents', color: 'var(--oa-link-line-agent)' },
  { scene: 'openatelier.core/conversation', label: 'link.class.conversation', icon: 'github/comment', color: 'var(--oa-link-line-session)' },
]

/**
 * A scene's place in {@link LINK_CLASSES}.
 * @param scene - a scene.
 * @returns its index; scenes outside the table go last.
 */
export function linkClassRank(scene: SceneKind): number {
  const index = LINK_CLASSES.findIndex(linkClass => linkClass.scene === scene)
  return index < 0 ? LINK_CLASSES.length : index
}

/**
 * The colour of a line carrying these scenes: the first one's (S9 三).
 * @param scenes - the scenes, in S9's order.
 * @returns a CSS colour; the plain line colour when none is linked content.
 */
export function linkColorOf(scenes: readonly SceneKind[]): string {
  const [first] = scenes
  return (first === undefined ? undefined : linkClassOf(first)?.color) ?? 'var(--oa-link-line)'
}

/**
 * The linked scene's entry.
 * @param scene - a scene.
 * @returns its entry; undefined for a scene that is not linked content.
 */
export function linkClassOf(scene: SceneKind): LinkClass | undefined {
  return LINK_CLASSES.find(linkClass => linkClass.scene === scene)
}

/** A scene whose target is an address: what a link in a conversation or a tool names. */
export type AddressScene = { [S in SceneKind]: CanvasSceneMap[S] extends AddressTarget ? S : never }[SceneKind]

/** The address DeepSeek Harness gives a sub-agent's conversation (ui-subagent `dsh-resource://subagentchat/session/…`). */
const SUBAGENT_ADDRESS_PREFIX = 'dsh-resource://subagentchat/'
/** A file as DeepSeek Harness names it (`dsh-resource://file/absolute/…`, `dsh-resource://file/session/…`). */
const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'
/** Addresses of DeepSeek Harness resources; the ones not listed here are nothing the canvas opens. */
const HARNESS_ADDRESS_PREFIX = 'dsh-resource://'
const WEB_ADDRESS = /^https?:\/\//iu
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'tif', 'tiff'])
const DOCUMENT_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'txt', 'text', 'rst', 'adoc', 'pdf'])
/** Files known by their whole name that are read, not run (S9: 按完整文件名认). */
const DOCUMENT_FILE_NAMES = new Set(['readme', 'license', 'licence', 'changelog', 'authors', 'notice', 'copying'])

/** The last part of a path, without a query, a fragment or a line suffix like `:12`. */
function fileNameOf(address: string): string {
  const withoutSuffix = address.replace(/[?#].*$/u, '').replace(/:\d+(?::\d+)?$/u, '')
  const parts = withoutSuffix.split(/[\\/]/u)
  return parts.at(-1)?.toLowerCase() ?? ''
}

/**
 * Which linked scene an address opens.
 * @param address - a file path, a web address, or a DeepSeek Harness resource address (a file or a sub-agent).
 * @returns the scene; undefined for a harness resource the canvas does not open.
 */
export function sceneOfAddress(address: string): AddressScene | undefined {
  if (address.startsWith(SUBAGENT_ADDRESS_PREFIX)) return 'openatelier.core/subagent'
  const isHarnessFile = address.startsWith(FILE_ADDRESS_PREFIX)
  if (address.startsWith(HARNESS_ADDRESS_PREFIX) && !isHarnessFile) return undefined
  if (WEB_ADDRESS.test(address)) return 'openatelier.core/web'
  const fileName = fileNameOf(address)
  const dot = fileName.lastIndexOf('.')
  const hasExtension = dot > 0
  const extension = hasExtension ? fileName.slice(dot + 1) : ''
  const stem = hasExtension ? fileName.slice(0, dot) : fileName
  if (IMAGE_EXTENSIONS.has(extension)) return 'openatelier.core/image'
  const isDocument = DOCUMENT_EXTENSIONS.has(extension) || (DOCUMENT_FILE_NAMES.has(stem) && extension === '')
  if (isDocument) return 'openatelier.core/document'
  return 'openatelier.core/code'
}
