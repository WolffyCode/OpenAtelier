/** Only the version command is supported in installation fixtures. */
import { appendFileSync } from 'node:fs'

const { journal } = JSON.parse(process.env.OA_TEST_NETWORK)
if (process.argv.length !== 3 || process.argv[2] !== '--version') {
  throw new Error('Unexpected CLI operation')
}
appendFileSync(journal, JSON.stringify({ event: 'version', pid: process.pid }) + '\n')
process.stdout.write('2.1.326 (Claude Code)\n')
