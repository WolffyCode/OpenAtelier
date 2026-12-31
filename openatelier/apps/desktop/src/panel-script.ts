/** Fixed JavaScript for Automation program. All installation data arrives separately as one JSON argument. */
export const panelScript = String.raw`
ObjC.import('AppKit')

function run(argv) {
  const job = JSON.parse(argv[0])
  const input = $.NSFileHandle.fileHandleWithStandardInput
  const output = $.NSFileHandle.fileHandleWithStandardOutput
  const pid = $.NSProcessInfo.processInfo.processIdentifier
  const app = $.NSApplication.sharedApplication
  app.setActivationPolicy(1)
  app.finishLaunching

  function log(event, nativeAt) {
    const line = JSON.stringify({ event, pid, at: Date.now(), nativeAt, attempt: job.attempt, version: job.version })
    output.writeData($(line + '\n').dataUsingEncoding($.NSUTF8StringEncoding))
  }
  function read(handle, offset, size) {
    handle.seekToFileOffset(offset)
    const bytes = handle.readDataOfLength(size)
    return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding)) || ''
  }

  let started = false
  let done = false
  let error = ''
  let began = false
  let moving = false
  let cursor = job.cursor
  let offset = job.offset
  function desktop() {
    const end = input.seekToEndOfFile
    if (end < offset) offset = 0
    if (end === offset) return
    const lines = read(input, offset, end - offset).split('\n')
    offset = end
    for (const line of lines) {
      if (!line) continue
      let entry
      try { entry = JSON.parse(line) } catch (_) { continue }
      if (entry.attempt !== job.attempt) continue
      if (entry.event === 'launch-after-update') started = true
      if (entry.event === 'startup-error' || entry.event === 'interrupted' ||
          entry.event === 'window-hide' || entry.event === 'window-minimize' ||
          entry.event === 'window-close' || entry.event === 'window-closed') done = true
      if ((entry.event === 'window-ready' || entry.event === 'page-ready') &&
          entry.visible && !entry.hidden && !entry.minimized && entry.onScreen) done = true
    }
  }

  function installer() {
    if (!cursor) return
    const manager = $.NSFileManager.defaultManager
    if (!manager.fileExistsAtPath(cursor.file)) return
    const stat = ObjC.deepUnwrap(manager.attributesOfItemAtPathError(cursor.file, null))
    if (stat.NSFileType !== 'NSFileTypeRegular' || stat.NSFileOwnerAccountID !== job.uid ||
        stat.NSFileReferenceCount !== 1 || (cursor.inode && cursor.inode !== stat.NSFileSystemFileNumber) ||
        stat.NSFileSize < cursor.offset || stat.NSFileSize - cursor.offset > 65536) {
      cursor = null
      return
    }
    cursor.inode = stat.NSFileSystemFileNumber
    const size = stat.NSFileSize - cursor.offset
    if (!size) return
    const handle = $.NSFileHandle.fileHandleForReadingAtPath(cursor.file)
    let text
    try { text = read(handle, cursor.offset, size) } finally { handle.closeFile }
    if (!text.endsWith('\n')) return
    cursor.offset += size
    for (const line of text.split('\n')) {
      const match = /ShipIt\[\d+:\d+\]\s+(.+)/.exec(line)
      if (!match) continue
      const message = match[1]
      const stamp = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3}) ShipIt\[/.exec(line)
      const time = stamp ? Date.parse(stamp[1] + 'T' + stamp[2]) : NaN
      const nativeAt = Number.isFinite(time) ? time : undefined
      if (message.startsWith('Beginning installation')) {
        began = true
        log('native-began-observed', nativeAt)
      }
      if (!began) continue
      if (!moving && message.startsWith('Moving bundle from ')) {
        moving = true
        log('native-replacing-observed', nativeAt)
      } else if (message.startsWith('Installation completed successfully')) {
        log('native-installed-observed', nativeAt)
        started = true
      } else if (message.startsWith('Successfully launched application at ')) {
        log('native-launched-observed', nativeAt)
      } else if (message.startsWith('Could not launch application at ')) {
        error = '新版已安装，但系统未能打开应用'
      } else if (message.startsWith('Installation cancelled')) {
        error = '系统取消了安装，可在“关于”里重试'
      } else if (/^(Installation error|Too many attempts to install)/.test(message)) {
        error = '系统未能安装更新，可在“关于”里重试'
      }
    }
  }

  const frame = (x, y, w, h) => $.NSMakeRect(x, y, w, h)
  const panel = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer(frame(0, 0, 376, 164), 129, 2, false)
  panel.title = 'OpenAtelier'
  panel.titleVisibility = 1
  panel.titlebarAppearsTransparent = true
  panel.hidesOnDeactivate = false
  panel.movableByWindowBackground = true
  function add(view) { panel.contentView.addSubview(view); return view }
  const icon = add($.NSImageView.alloc.initWithFrame(frame(24, 85, 56, 56)))
  icon.image = $.NSWorkspace.sharedWorkspace.iconForFile(job.bundle)
  function label(text, y, size) {
    const field = $.NSTextField.labelWithString(text)
    field.frame = frame(96, y, 264, 24)
    field.font = $.NSFont.systemFontOfSize(size)
    return add(field)
  }
  const title = label('正在安装更新', 114, 17)
  const detail = label('完成后会自动打开 OpenAtelier', 86, 13)
  detail.textColor = $.NSColor.secondaryLabelColor
  const bar = add($.NSProgressIndicator.alloc.initWithFrame(frame(24, 60, 328, 12)))
  bar.indeterminate = true
  bar.startAnimation(null)
  function button(text, x) {
    const control = $.NSButton.alloc.initWithFrame(frame(x, 12, 106, 34))
    control.bezelStyle = 1
    control.setButtonType(1)
    control.title = text
    return add(control)
  }
  const dismiss = button('收起', 254)
  const retry = button('打开应用', 146)
  retry.hidden = true
  panel.center
  panel.orderFrontRegardless
  log('progress-installing')
  let shownStart = false
  let stopAt = 0
  let parentGone = false
  function refresh() {
    if (!parentGone && $.NSRunningApplication.runningApplicationWithProcessIdentifier(job.parent).isNil()) {
      parentGone = true
      log('old-desktop-gone-observed')
    }
    try { installer() } catch (_) { cursor = null }
    desktop()
    if (done) return
    if (!error && !shownStart && started) {
      title.stringValue = '正在启动新版'
      detail.stringValue = '正在打开 OpenAtelier'
      shownStart = true
      log('progress-starting')
    }
    if (!error && Date.now() >= job.expires) error = started ? '未收到新版窗口的显示确认' : '未收到系统的安装结果'
    if (error && !stopAt) {
      stopAt = Date.now() + 30000
      bar.stopAnimation(null)
      bar.hidden = true
      title.stringValue = '未能确认更新完成'
      detail.stringValue = error
      retry.hidden = false
      log('progress-error')
    }
  }
  while (!done) {
    refresh()
    if (done || (stopAt && Date.now() >= stopAt)) break
    const until = $.NSDate.dateWithTimeIntervalSinceNow(0.2)
    const event = app.nextEventMatchingMaskUntilDateInModeDequeue(0xffffffff, until, $.NSDefaultRunLoopMode, true)
    if (!event.isNil()) app.sendEvent(event)
    app.updateWindows
    if (dismiss.state === 1) {
      log('progress-dismissed')
      break
    }
    if (!retry.hidden && retry.state === 1) {
      retry.state = 0
      const info = $.NSDictionary.dictionaryWithContentsOfFile(job.bundle + '/Contents/Info.plist')
      if (!info.isNil() && ObjC.unwrap(info.objectForKey('CFBundleIdentifier')) === job.identifier &&
          $.NSWorkspace.sharedWorkspace.openURL($.NSURL.fileURLWithPath(job.bundle))) break
      detail.stringValue = '未能打开应用，请稍后从访达重试'
    }
  }
  panel.orderOut(null)
  log('progress-finished')
}
`
