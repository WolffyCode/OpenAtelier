import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// The updater asks only when macOS returns DIRECT. Never send the rest of the login environment.
const file = join(process.argv[2], 'packages/oa/backend-core/configuration/lib/environment.js')
const { getLoginEnvironment } = await import(pathToFileURL(file).href)
const env = await getLoginEnvironment()
process.send({ https: env.https_proxy || env.HTTPS_PROXY, bypass: env.no_proxy || env.NO_PROXY })
