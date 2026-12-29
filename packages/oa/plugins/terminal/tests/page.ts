import './settings.ts'
import './terminal.ts'
import './input.ts'
import { solarizedDark } from '@openatelier/contracts-backend'
import { Terminal } from '@xterm/xterm'
import { TerminalViewport } from '../src/client/views/screen/viewport.ts'
import { TerminalScreen } from '../src/client/views/screen/index.ts'

declare global { interface Window { RawTerminal: typeof Terminal; solarizedDark: typeof solarizedDark } }
window.solarizedDark = solarizedDark
window.RawTerminal = Terminal

window.TerminalScreen = TerminalScreen
window.nextFrame = () => new Promise(requestAnimationFrame)

window.TerminalViewport = TerminalViewport
