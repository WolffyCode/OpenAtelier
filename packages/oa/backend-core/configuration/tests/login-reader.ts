import { existsSync, writeFileSync } from 'node:fs'
import { getLoginEnvironment } from '../src/environment.ts'

const env = await getLoginEnvironment()
if (env.LOGIN_OK !== 'yes') throw new Error('Login did not succeed')
function retained() {
  globalThis.gc!()
  const { heapUsed, arrayBuffers } = process.memoryUsage()
  return heapUsed + arrayBuffers
}
const before = retained()
writeFileSync('go', '')
const start = performance.now()
while (!existsSync('written')) {
  if (performance.now() - start > 5000) throw new Error('Writer did not finish')
  await new Promise(resolve => setTimeout(resolve, 10))
}
console.log(retained() - before)
