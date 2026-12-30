/** Stand in for the launching window. Only the parent gets the one-use address. */
import { openApplication } from '../../apps/web/lib/application.js'

try {
  let url
  const { state, guard } = await openApplication(process.argv[2], address => { url = address })
  process.send({ state, guard, url })
} catch (error) {
  process.send({ code: error.code, message: error.message })
} finally {
  process.disconnect()
}
