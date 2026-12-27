import { runOa } from '../src/index.ts'

process.exitCode = await runOa(process.argv.slice(2), process.cwd())
