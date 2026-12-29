import { ready, startup } from '../src/launch.ts'

ready(await startup<string>())
