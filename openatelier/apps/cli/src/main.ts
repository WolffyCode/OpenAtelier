#!/usr/bin/env node
import { openDataRoot } from '@openatelier/backend-core-configuration/root'
import { runCommand } from './index.ts'

const root = openDataRoot()
const result = await runCommand(root,process.argv.slice(2))
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
process.exitCode = result.code
