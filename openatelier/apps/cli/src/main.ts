#!/usr/bin/env node
import { DataRootError, openDataRoot } from '@openatelier/backend-core-configuration/root'
import { commandFailure, runCommand } from './index.ts'

async function main(args: string[]) {
  try {
    return await runCommand(openDataRoot(), args)
  } catch (error) {
    const failure = error instanceof DataRootError ? error : { code: 'oa:error.internal', message: '无法打开数据目录' }
    return commandFailure(failure, args.includes('--json'))
  }
}

const result = await main(process.argv.slice(2))
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
process.exitCode = result.code
