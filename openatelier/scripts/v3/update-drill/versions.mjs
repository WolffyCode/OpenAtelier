/** Require the public signing run's exact revision and ZIP digest before opening either application. */
export const firstRelease = {
  version: '0.1.4',
  commit: '9cf21a75d8d8922bf638db6f61851252dc9db199',
  digest: 'bef51a18cf2f208dadd61f92630733ff46f5bbb1aa273f21b8238cd8a5ee8888',
}
export const publishedUpdate = {
  version: '0.1.5',
  commit: process.env.OA_UPDATE_BUILD,
  digest: process.env.OA_UPDATE_DIGEST,
}
