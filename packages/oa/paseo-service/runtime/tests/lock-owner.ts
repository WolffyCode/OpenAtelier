import { lockBackend } from '../src/index.ts'

const release = await lockBackend(process.env.OA_DATA_ROOT!)
process.once('disconnect', () => { release(); process.exit() })
process.send!('ready')
