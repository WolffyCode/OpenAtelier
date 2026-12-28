/** Scope test discovery and environment to the invoking workspace package. */
export default {
  root: process.cwd(),
  envDir: false,
  test: { include: ['tests/**/*.spec.ts'], maxWorkers: 2 },
}
