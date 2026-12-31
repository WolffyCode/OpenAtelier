// The verifier's own checkout remains on the original release across both upgrades.
export const baseVersion = '0.1.4'

/** The outgoing desktop owns the installation panel. Both paths start with the same release. */
export function upgradePlan(from, to) {
  if (from === baseVersion && (to === '0.1.5' || to === '0.1.6')) {
    return { from, to, hasPanel: false, scenarios: ['normal'] }
  }
  if ((from === '0.1.5' && to === '0.1.6') || (from === '0.1.6' && to === '0.1.7')) {
    return { from, to, hasPanel: true, scenarios: ['normal', 'cached', 'during', 'retry'] }
  }
  throw new Error('Unsupported public upgrade')
}

/** Require the public signing run's exact revision and ZIP digest before opening either application. */
export const firstRelease = {
  version: baseVersion,
  commit: '9cf21a75d8d8922bf638db6f61851252dc9db199',
  digest: 'bef51a18cf2f208dadd61f92630733ff46f5bbb1aa273f21b8238cd8a5ee8888',
}
export const publishedUpdate = {
  version: '0.1.6',
  commit: 'a4e3d38159d62b48e7198f21e1c6ab7bc7e4b7fa',
  digest: '1787b0a202af29aa27d50b95b4be7a35db5c86395bb4b93817cca29c11d5c193',
}
