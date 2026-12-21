/**
 * Put the private daemon's esbuild where it is looked for outside the archive.
 * @param runtime Prepared dsh directory.
 * @param resourcesDir Assembled application resources directory.
 * @param target Platform the application is built for.
 * @returns The program placed there.
 */
export function placeDaemonCompiler(runtime: string, resourcesDir: string, target: { platform: string; arch: string }): Promise<string>
