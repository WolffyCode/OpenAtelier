/** Desktop identity shared by the packager, development launcher and shell. */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

const firstPort = 12000
const portsPerCheckout = 3
const checkoutSlots = 12000
const channels = {
  release: { appName: 'OpenAtelier', documentsFolder: 'OpenAtelier' },
  beta: { appName: 'OpenAtelier Beta', documentsFolder: 'OpenAtelier Beta' },
  alpha: { appName: 'OpenAtelier Alpha', documentsFolder: 'OpenAtelier Alpha' },
  dev: { appName: 'OpenAtelier Dev', documentsFolder: 'OpenAtelier Dev' },
}

/** Resolve one channel. The desktop application directory identifies a development worktree.
 * @param channel Package channel or dev.
 * @param appRoot Absolute apps/desktop directory for dev.
 * @returns Product and channel-specific identifiers.
 */
export function desktopIdentity(channel = 'alpha', appRoot) {
  if (typeof channel !== 'string' || !Object.hasOwn(channels, channel)) throw new Error(`Invalid desktop channel: ${channel}`)
  let suffix = channel === 'release' ? '' : `.${channel}`
  let portBase
  if (channel === 'dev') {
    if (!appRoot || !isAbsolute(appRoot)) throw new Error('Development requires an absolute desktop directory')
    const hash = createHash('sha256').update(resolve(appRoot)).digest('hex').slice(0, 12)
    suffix += `.${hash}`
    portBase = firstPort + portsPerCheckout * (Number.parseInt(hash, 16) % checkoutSlots)
  }
  return {
    ...channels[channel], channel, productName: 'OpenAtelier', productVersion: '0.0.0', appId: `com.wolffycode.openatelier${suffix}`,
    protocol: channel === 'release' ? 'openatelier' : `openatelier-${channel}`,
    copyright: 'Copyright © 2026 WolffyCode. Based on DeepSeek Harness (MIT).',
    welcomeBrand: 'oa-brand/wordmark.svg', icon: `oa-icons/${channel}/icon.png`, macIcon: `oa-icons/${channel}/icon.icns`, portBase,
    developmentRoot: channel === 'dev' ? join(appRoot, '.desktop-dev', 'oa') : undefined,
  }
}

/** The page of the source code and of its releases. */
export const REPOSITORY_URL = 'https://github.com/WolffyCode/OpenAtelier'

/** Address of the folder a package reads its updates from: the files of one GitHub release that carries this line's
 * packages of one channel for one platform. Its tag names the line, the channel and the platform. The repository's
 * other releases belong to OpenAtelier 1, the one GitHub calls the latest included, so nothing here reads that one.
 * @param channel Packaged channel.
 * @param target Platform and architecture of the package, such as mac-arm64.
 * @returns The address, ending in a slash.
 */
export function desktopUpdateFeedUrl(channel, target) {
  return `${REPOSITORY_URL}/releases/download/openatelier-2.0-${desktopIdentity(channel).channel}-${target}/`
}

/** Resolve paths without creating files.
 * @param identity Resolved channel.
 * @param home User home directory.
 * @param override Optional absolute package data root.
 * @returns Paths reserved for this channel.
 */
export function desktopPaths(identity, home, override) {
  const root = identity.developmentRoot ?? override ?? join(home, '.oa', identity.channel)
  if (!isAbsolute(root)) throw new Error('OA_DATA_ROOT must be an absolute path')
  return {
    root, home: join(root, 'dsh'), userData: join(root, 'electron'), logs: join(root, 'logs'),
    documents: identity.developmentRoot ? join(root, 'documents') : undefined,
  }
}

/** Check root ownership before any component can create its files.
 * @param identity Resolved channel.
 * @param paths Resolved directories.
 * @param version Version recorded on first use.
 */
export function initializeDesktopRoot(identity, paths, version) {
  mkdirSync(paths.root, { recursive: true, mode: 0o700 })
  const marker = join(paths.root, 'oa-root.json')
  const record = { formatVersion: 1, channel: identity.channel, createdBy: version }
  try {
    writeFileSync(marker, JSON.stringify(record) + '\n', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const stored = JSON.parse(readFileSync(marker, 'utf8'))
    if (stored?.channel !== identity.channel || stored.formatVersion !== record.formatVersion) {
      throw new Error(`Incompatible OpenAtelier channel or format in ${marker}`)
    }
  }
  for (const path of [paths.home, paths.userData, paths.logs, paths.documents]) {
    if (path) mkdirSync(path, { recursive: true, mode: 0o700 })
  }
}

/** Set the shell startup policy and the environment inherited by every desktop Host, including replacements.
 * @param environment Destination environment.
 * @param identity Resolved channel.
 * @param paths Validated data locations.
 * @param version Application version.
 */
export function configureDesktopEnvironment(environment, identity, paths, version) {
  Object.assign(environment, {
    OA_CHANNEL: identity.channel, OA_DATA_ROOT: paths.root, OA_DOCUMENTS_FOLDER: identity.documentsFolder,
    DSH_HOME: paths.home, DSH_TELEMETRY_DISABLED: '1', DSH_DESKTOP_ACCOUNT_SIGN_IN: 'off',
    DSH_DESKTOP_STARTUP_WELCOME: 'off',
    DSH_PRODUCT_NAME: identity.appName, DSH_PRODUCT_COPYRIGHT: identity.copyright,
    DSH_USER_AGENT_PRODUCT: 'openatelier', DSH_USER_AGENT_VERSION: version,
    DSH_USER_AGENT_URL: REPOSITORY_URL, DSH_USER_AGENT_SUFFIX: `oa-channel/${identity.channel}`,
  })
  if (paths.documents) environment.OA_DOCUMENTS_DIRECTORY = paths.documents
  else delete environment.OA_DOCUMENTS_DIRECTORY
}
