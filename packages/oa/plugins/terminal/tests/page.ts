import './settings.ts'
import './input.ts'
import { Terminal } from '@xterm/xterm'
import { TerminalViewport } from '../src/client/views/screen/viewport.ts'
import { TerminalScreen } from '../src/client/views/screen/index.ts'

declare global { interface Window { RawTerminal: typeof Terminal } }
window.RawTerminal = Terminal

window.TerminalScreen = TerminalScreen
window.nextFrame = () => new Promise(requestAnimationFrame)

window.TerminalViewport = TerminalViewport
