#!/usr/bin/env node
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runCommand } from './index.ts'

const root = process.env.OA_DATA_ROOT ?? join(homedir(),'.openatelier')
const result = await runCommand(root,process.argv.slice(2))
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
process.exitCode = result.code
