/** Some rows of settings, as a page draws them. Its page is made of what was built, as the stylesheets are modules only there. */
import { useState } from 'react'
import { installStyle, theme } from '@openatelier/frontend-ui-base'
import {
  mountReact, SettingsGroup, SettingsQuestion, SettingsRow, SettingsSelect, SettingsSwitch, SettingsButton,
} from '@openatelier/frontend-ui-react'

const state = { presses: [] as boolean[], failures: 0 }

function Page() {
  const [mode, setMode] = useState('free')
  const [isOn, setOn] = useState(false)
  const [isAsking, setAsking] = useState(false)
  return <>
    <SettingsGroup>
      <SettingsRow name="模式"><SettingsSelect label="模式" value={mode} onPick={setMode}
        options={[{ value: 'free', label: '无限画布' }, { value: 'right', label: '向右扩展' }]} /></SettingsRow>
      <SettingsRow name="跟随"><SettingsSwitch label="跟随" isOn={isOn} onChange={(next, press) => {
        state.presses.push(press.nativeEvent.isTrusted)
        setOn(next)
      }} /></SettingsRow>
      <SettingsRow name="删掉"><SettingsButton onClick={() => { setAsking(true) }}>删掉…</SettingsButton></SettingsRow>
    </SettingsGroup>
    {isAsking && <SettingsQuestion title="删掉吗？" cancelLabel="取消" confirmLabel="删掉" isDanger onCancel={() => { setAsking(false) }}
      onConfirm={(press) => {
        state.presses.push(press.nativeEvent.isTrusted)
        setAsking(false)
      }}>
      <p>删掉就没有了。</p>
    </SettingsQuestion>}
  </>
}

installStyle(theme)
/** Throws from the start, or once it is pressed. */
function Broken({ isAtOnce }: { isAtOnce: boolean }) {
  const [isBroken, setBroken] = useState(isAtOnce)
  if (isBroken) throw new Error('cannot be drawn')
  return <button type="button" onClick={() => { setBroken(true) }}>弄坏</button>
}

const control = {
  state, unmount: mountReact(document.body, <Page />, () => {}),
  mountBroken(isAtOnce: boolean) {
    const unmount = mountReact(document.body, <Broken isAtOnce={isAtOnce} />, () => {
      state.failures++
      unmount()
    })
  },
}
declare global { interface Window { parts: typeof control } }
window.parts = control
