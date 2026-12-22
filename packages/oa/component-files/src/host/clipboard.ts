/**
 * Files on the computer's clipboard, for the Finder and other programs to paste. Reading it back is the browser's: a
 * paste brings the files with it, and the system asks nobody for that.
 * @module
 */
import { failure } from './failures.ts'
import { runMacScript, type RunScript } from './mac-script.ts'

/** Puts files on the clipboard. @param paths - their absolute paths. */
export type PutOnClipboard = (paths: readonly string[]) => Promise<void>

/**
 * Its argument names a clipboard of its own; empty is everybody's. The paths come as JSON on the standard input, as
 * thousands of them are more than a command line holds, and go along as text, for a terminal.
 *
 * Everybody's clipboard takes what is written after the script went on, and what is still on its way when the script ends
 * is lost: of 400 files about half were there. Reading an item back waits until it is there, for that item alone. A
 * clipboard with a name does not lose any, so no test sees this.
 *
 * Every clearing counts the clipboard on, so another count means that somebody else put something there since: the files
 * were there, and are not what is pasted next.
 */
const CLIPBOARD_SCRIPT = `
ObjC.import('AppKit');
function run([name]) {
  const read = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const paths = JSON.parse($.NSString.alloc.initWithDataEncoding(read, $.NSUTF8StringEncoding).js);
  const board = name === '' ? $.NSPasteboard.generalPasteboard : $.NSPasteboard.pasteboardWithName(name);
  const count = Number(board.clearContents);
  board.writeObjects($(paths.map(path => $.NSURL.fileURLWithPath(path))));
  board.setStringForType($(paths.join('\\n')), 'public.utf8-plain-text');
  const items = board.pasteboardItems;
  const isTextThere = !board.stringForType('public.utf8-plain-text').isNil();
  const areFilesThere = Number(items.count) === paths.length
    && paths.every((_, at) => !items.objectAtIndex(at).dataForType('public.file-url').isNil());
  const isReplaced = Number(board.changeCount) !== count;
  return isReplaced || (isTextThere && areFilesThere) ? 'done' : 'refused';
}`

/**
 * The clipboard of this computer.
 * @param platform - the system; only the Mac's is known so far.
 * @param name - a clipboard of its own, which nobody else reads; everybody's without it.
 * @param run - runs the system's script runner.
 * @returns the function that puts files there.
 */
export function systemClipboard(platform: NodeJS.Platform, name = '', run: RunScript = runMacScript): PutOnClipboard {
  if (platform !== 'darwin') return noClipboard
  return async (paths) => {
    const { printed, failure: cause } = await run(CLIPBOARD_SCRIPT, [name], JSON.stringify(paths))
    if (printed.trim() !== 'done') throw failure('file-change/clipboard-unavailable', paths[0] ?? '', cause)
  }
}

/** Takes nothing, for a computer whose clipboard the application cannot write files to. @returns never; it fails. */
export const noClipboard: PutOnClipboard = paths => Promise.reject(failure('file-change/clipboard-unavailable', paths[0] ?? ''))
