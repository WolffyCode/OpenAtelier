import { TerminalScreen } from '../src/client/views/screen/index.ts'

window.TerminalScreen = TerminalScreen
window.nextFrame = () => new Promise(requestAnimationFrame)
