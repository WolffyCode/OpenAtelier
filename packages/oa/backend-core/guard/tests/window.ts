import { startup } from '../src/launch.ts'
import { launchGuard, type Launch } from '../src/index.ts'

void startup<Launch>().then(launchGuard)
