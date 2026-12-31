import AppKit
import CoreGraphics
import Darwin
import Foundation

// The caller supplies the exact installed executable. Read window metadata only.
let executable = CommandLine.arguments[1]
func pathOf(_ pid: pid_t) -> String? {
    var bytes = [CChar](repeating: 0, count: 4096)
    let count = proc_pidpath(pid, &bytes, UInt32(bytes.count))
    return count > 0 ? String(cString: bytes) : nil
}

// Deliver Command-H to this PID only. Never request permissions or send a global key.
if CommandLine.arguments.count == 3 {
    guard let pid = pid_t(CommandLine.arguments[2]), pathOf(pid) == executable else { exit(2) }
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(4) }
    guard CGPreflightPostEventAccess() else { exit(5) }
    for down in [true, false] {
        guard let key = CGEvent(keyboardEventSource: nil, virtualKey: 4, keyDown: down) else { exit(6) }
        key.flags = .maskCommand
        key.postToPid(pid)
    }
    exit(0)
}

struct Window: Encodable {
    let pid: pid_t
    let id: Int
    let width: Int
    let height: Int
    let layer: Int
    let panel: Bool
    let front: Bool
}
struct Sample: Encodable {
    let at: Int64
    let desktops: [pid_t]
    let windows: [Window]
}

var desktops = Set<pid_t>()
func sample() throws {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                               kCGNullWindowID) as? [[String: Any]] else { exit(3) }
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let windows = rows.compactMap { row -> Window? in
        guard let pid = row[kCGWindowOwnerPID as String] as? pid_t,
              let path = pathOf(pid), path == executable || path == "/usr/bin/osascript",
              let id = row[kCGWindowNumber as String] as? Int,
              let layer = row[kCGWindowLayer as String] as? Int,
              let alpha = row[kCGWindowAlpha as String] as? Double, alpha > 0,
              let bounds = row[kCGWindowBounds as String] as? [String: Any],
              let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return nil }
        let visible = rect.intersection(CGDisplayBounds(CGMainDisplayID()))
        guard visible.width > 0, visible.height > 0 else { return nil }
        return Window(pid: pid, id: id, width: Int(visible.width), height: Int(visible.height),
                      layer: layer, panel: path != executable, front: front == pid)
    }
    for window in windows where !window.panel { desktops.insert(window.pid) }
    desktops = desktops.filter { pathOf($0) == executable }
    let sample = Sample(at: Int64(Date().timeIntervalSince1970 * 1000), desktops: desktops.sorted(), windows: windows)
    var data = try JSONEncoder().encode(sample)
    data.append(10)
    try FileHandle.standardOutput.write(contentsOf: data)
}

while getppid() > 1 {
    try autoreleasepool { try sample() }
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
}
