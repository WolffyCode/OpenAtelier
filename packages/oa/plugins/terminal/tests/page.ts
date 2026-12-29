import './input.ts'
import { Terminal } from '@xterm/xterm'

import { TerminalScreen } from '../src/client/views/screen/index.ts'

declare global { interface Window { RawTerminal: typeof Terminal } }
window.RawTerminal = Terminal

window.TerminalScreen = TerminalScreen
window.nextFrame = () => new Promise(requestAnimationFrame)
