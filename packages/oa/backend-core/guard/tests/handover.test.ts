import test from 'node:test'
import { exercise } from './ownership.ts'

test('交接时只认最后接上的看守', () => exercise(1))
