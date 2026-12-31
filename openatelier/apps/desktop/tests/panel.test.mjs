/** Exercise the shipped JXA program against a deterministic event queue. No system GUI is opened. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { panelScript } from '../src/panel-script.ts'

function exercise({ native = '', identifier = 'example.test', expired = false, rotated = false, step }) {
  const events = []
  const buttons = []
  const labels = []
  const opens = []
  const attempt = 'one'
  let clock = 0
  let journal = ''
  let ticks = 0
  const write = (event, fields = {}) => { journal += JSON.stringify({ attempt, event, ...fields }) + '\n' }
  const empty = () => {}
  const nil = { isNil: () => true }
  const content = source => ({
    get seekToEndOfFile() { return source().length },
    seekToFileOffset(offset) { this.offset = offset },
    readDataOfLength(size) { return source().slice(this.offset, this.offset + size) },
  })
  const panel = { contentView: { addSubview: empty }, orderOut: empty }
  const bar = { startAnimation: empty, stopAnimation: empty }
  const app = {
    setActivationPolicy: empty,
    nextEventMatchingMaskUntilDateInModeDequeue() {
      assert.ok(++ticks <= 10)
      step({ ticks, write, buttons, labels, events, bar, advance: ms => { clock += ms } })
      return nil
    },
  }
  const $ = Object.assign(value => ({ dataUsingEncoding: () => value }), {
    NSFileHandle: {
      fileHandleWithStandardInput: content(() => journal),
      fileHandleWithStandardOutput: { writeData: line => events.push(JSON.parse(line).event) },
      fileHandleForReadingAtPath: () => content(() => native),
    },
    NSFileManager: { defaultManager: {
      fileExistsAtPath: () => true, attributesOfItemAtPathError: () => ({
        NSFileType: 'NSFileTypeRegular', NSFileOwnerAccountID: 501, NSFileReferenceCount: 1,
        NSFileSystemFileNumber: rotated ? 2 : 1, NSFileSize: native.length,
      }),
    } },
    NSProcessInfo: { processInfo: { processIdentifier: 22 } },
    NSApplication: { sharedApplication: app },
    NSRunningApplication: { runningApplicationWithProcessIdentifier: () => nil },
    NSPanel: { alloc: { initWithContentRectStyleMaskBackingDefer: () => panel } },
    NSMakeRect: empty,
    NSImageView: { alloc: { initWithFrame: () => ({}) } },
    NSWorkspace: { sharedWorkspace: { iconForFile: empty, openURL: path => opens.push(path) } },
    NSTextField: { labelWithString: stringValue => { labels.push({ stringValue }); return labels.at(-1) } },
    NSFont: { systemFontOfSize: empty }, NSColor: {},
    NSProgressIndicator: { alloc: { initWithFrame: () => bar } },
    NSButton: { alloc: { initWithFrame: () => { buttons.push({ setButtonType: empty }); return buttons.at(-1) } } },
    NSDate: { dateWithTimeIntervalSinceNow: empty },
    NSString: { alloc: { initWithDataEncoding: bytes => bytes } },
    NSDictionary: { dictionaryWithContentsOfFile: () => ({ isNil: () => false, objectForKey: () => identifier }) },
    NSURL: { fileURLWithPath: path => path },
  })
  const job = { attempt, uid: 501, identifier: 'example.test', bundle: '/Sample.app', expires: expired ? 0 : 900000,
    offset: 0, cursor: { inode: 1, offset: 0 } }
  runInNewContext(panelScript + '\nrun(argv)', { $, ObjC: { import: empty, unwrap: v => v, deepUnwrap: v => v },
    Date: { now: () => clock, parse: Date.parse }, argv: [JSON.stringify(job)] }, { timeout: 2000 })
  return { events, opens, ticks }
}

test('only the matching, displayed main window completes the transition', () => {
  const { events, ticks } = exercise({ step({ ticks, write, labels, bar }) {
    assert.ok(bar.indeterminate)
    if (ticks === 1) {
      assert.equal(labels[0].stringValue, '正在安装更新')
      write('window-close', { attempt: 'other' })
      write('launch-after-update')
    }
    if (ticks === 2) {
      assert.equal(labels[0].stringValue, '正在启动新版')
      write('window-ready', { visible: true, minimized: true, onScreen: true })
    }
    if (ticks === 3) write('page-ready', { visible: true, onScreen: true })
  } })
  assert.equal(ticks, 3)
  assert.deepEqual(events, ['progress-installing', 'old-desktop-gone-observed', 'progress-starting', 'progress-finished'])
})

test('dismissing progress never opens the application or reports success', () => {
  const result = exercise({ step({ buttons }) { buttons[0].state = 1 } })
  assert.deepEqual(result.opens, [])
  assert.deepEqual(result.events.slice(-2), ['progress-dismissed', 'progress-finished'])
})

test('missing startup confirmation offers a bounded check and exits even without input', () => {
  const { events, opens } = exercise({ expired: true, step({ labels, buttons, advance }) {
    assert.equal(labels[1].stringValue, '未收到系统的安装结果')
    assert.equal(buttons[1].hidden, false)
    advance(30001)
  } })
  assert.deepEqual(events.slice(-2), ['progress-error', 'progress-finished'])
  assert.deepEqual(opens, [])
})

const began = 'ShipIt[23:41] Beginning installation\n'
const failed = 'ShipIt[23:41] Installation error: discarded text\n'
for (const rotated of [true, false]) {
  test('ignore ' + (rotated ? 'rotated logs' : 'unmatched installer errors'), () => {
    const { events } = exercise({ rotated, native: (rotated ? began : '') + failed, step({ write }) { write('window-hide') } })
    assert.ok(!events.includes('progress-error'))
  })
}

for (const identifier of ['example.test', 'example.other']) {
  test('a failed installation opens only the expected application on request (' + identifier + ')', () => {
    const { opens, events } = exercise({ identifier, native: began + failed, step({ ticks, labels, buttons }) {
      if (ticks === 1) {
        assert.equal(labels[1].stringValue, '系统未能安装更新，可在“关于”里重试')
        buttons[1].state = 1
      } else buttons[0].state = 1
    } })
    assert.ok(events.includes('progress-error'))
    assert.deepEqual(opens, identifier === 'example.test' ? ['/Sample.app'] : [])
  })
}

test('the first move after installation begins marks replacement once', () => {
  const move = '2026-01-01 01:02:03.456 ShipIt[23:41] Moving bundle from sample\n'
  const { events } = exercise({ native: move + began + move + move, step({ write }) { write('window-close') } })
  assert.deepEqual(events.filter(e => e.startsWith('native-')), ['native-began-observed', 'native-replacing-observed'])
})
