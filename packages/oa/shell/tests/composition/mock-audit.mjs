/** Record rejected requests too. The mock's event stream only counts accepted script steps. */
import { channel } from 'node:diagnostics_channel'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

channel('http.server.response.finish').subscribe(({ request, response }) => {
  const row = { path: request.url, status: response.statusCode }
  appendFileSync(join(process.env.HOME, 'model-requests.jsonl'), JSON.stringify(row) + '\n')
})
