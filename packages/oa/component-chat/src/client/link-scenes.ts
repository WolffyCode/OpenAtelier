/** Classifies addresses supplied by conversation links and tools. @module */
import { CHAT_SCENES } from '../contract.ts'

type AddressScene = typeof CHAT_SCENES['code' | 'document' | 'image' | 'web' | 'subagent']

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
  if (/^dsh-resource:\/\/plan(?:-review)?\/[^/?#]+\/[^?#]+$/u.test(address)) return CHAT_SCENES.document
  if (address.startsWith(SUBAGENT_ADDRESS_PREFIX)) return CHAT_SCENES.subagent
  const isHarnessFile = address.startsWith(FILE_ADDRESS_PREFIX)
  if (address.startsWith(HARNESS_ADDRESS_PREFIX) && !isHarnessFile) return undefined
  if (WEB_ADDRESS.test(address)) return CHAT_SCENES.web
  const fileName = fileNameOf(address)
  const dot = fileName.lastIndexOf('.')
  const hasExtension = dot > 0
  const extension = hasExtension ? fileName.slice(dot + 1) : ''
  const stem = hasExtension ? fileName.slice(0, dot) : fileName
  if (IMAGE_EXTENSIONS.has(extension)) return CHAT_SCENES.image
  const isDocument = DOCUMENT_EXTENSIONS.has(extension) || (DOCUMENT_FILE_NAMES.has(stem) && extension === '')
  if (isDocument) return CHAT_SCENES.document
  return CHAT_SCENES.code
}
