/** Public update metadata and its immutable per-version archive. */
export const repository = 'WolffyCode/OpenAtelier'
export const branch = 'oa-v3-beta-feed'
export const feed = 'https://raw.githubusercontent.com/' + repository + '/refs/heads/' + branch + '/'
export const manifest = 'stable-mac.yml'
export const archiveName = version => 'OpenAtelier-v3-beta-' + version + '-mac-arm64.zip'
export const releaseUrl = version => 'https://github.com/' + repository + '/releases/download/oa-v3-beta-' + version + '/'
export const archiveUrl = version => releaseUrl(version) + archiveName(version)

/** Only the public channel can refer to a different host. A test feed stays on its loopback origin. */
export function archiveAllowed(base, target, expectedVersion) {
  if (base !== feed) return base.startsWith('http://127.0.0.1:') && target.startsWith(base)
  const version = /\/oa-v3-beta-(\d+\.\d+\.\d+)\//.exec(target)?.[1]
  return !!version && (expectedVersion === undefined || version === expectedVersion) && target === archiveUrl(version)
}
