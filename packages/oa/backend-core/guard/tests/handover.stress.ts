import test from 'node:test'
import { exercise } from './ownership.ts'

test('八种交接各二十轮', () => exercise(20))
