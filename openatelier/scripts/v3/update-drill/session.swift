import AppKit
import CoreGraphics
import Foundation

// A console account alone does not guarantee that LaunchServices can address its GUI.
let console = (try FileManager.default.attributesOfItem(atPath: "/dev/console")[.ownerAccountID] as? NSNumber)?.uint32Value
let probe = Process()
probe.executableURL = URL(fileURLWithPath: "/bin/launchctl")
probe.arguments = ["print", "gui/\(getuid())"]
probe.standardOutput = FileHandle.nullDevice
probe.standardError = FileHandle.nullDevice
try probe.run()
probe.waitUntilExit()
let active = console == getuid() && getuid() != 0
let gui = probe.terminationStatus == 0
let display = !NSScreen.screens.isEmpty
// No TCC changes or prompts. The drill captures only application elements over CDP.
let recording = CGPreflightScreenCaptureAccess()
let report = "console=\(active) gui=\(gui) display=\(display) screenCaptureForProbe=\(recording) accessibility=\(AXIsProcessTrusted()) postEvents=\(CGPreflightPostEventAccess())\n"
try report.write(toFile: CommandLine.arguments[1], atomically: true, encoding: .utf8)
print(report)
if !active || !gui || !display { exit(1) }
