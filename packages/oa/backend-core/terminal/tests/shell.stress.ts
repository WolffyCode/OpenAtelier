import test from 'node:test'
import { closeTogether } from './closing.ts'

test('并行关闭八个终端，五十轮不漏杀、不误杀', () => closeTogether(50))
