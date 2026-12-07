import type { FsIconSize } from '@openatelier/protocol';
import { z } from 'zod';
import { unavailable } from './fs-errors.ts';
import { normalizeAbsolutePath, type PathRules } from './host-paths.ts';
import type { RunSystemCommand } from './system-command.ts';

// 文件选择器里每一项的真实图标（需求 0070）：Mac 上跟访达用同一个来源，NSWorkspace 的 iconForFile。
// 经系统自带的 osascript 调，不用另装东西、不要授权；一批路径一次跑完，一批 200 项实测 0.5 秒左右

const OSASCRIPT = '/usr/bin/osascript';
// 一屏的行要 32 像素（16 点的图标在视网膜屏上两倍），图标视图一格和预览要 128 像素。按像素画到位图上，
// 不随 host 那台的屏幕倍数变
const PIXELS_OF_SIZE: Readonly<Record<FsIconSize, number>> = { small: 32, large: 128 };
// 机器忙时一批也该几秒内画完；再久的当画不出
const ICONS_TIMEOUT_MS = 10_000;
// 128 像素的图标一张最多几十 KB，base64 后大三分之一；200 张放得下
const ICONS_MAX_OUTPUT_BYTES = 32_000_000;

// 在 osascript 的 JavaScript 里跑：第一个参数是像素，后面是路径。每一项打印成 PNG 的 base64；不在的
// （看它自己，不跟着符号链接，所以断了的链接也有图）打印成 null。符号链接的图标系统自己带小箭头。
// 先按两倍像素画、再缩下来：有的应用给自己文件类型配的图标，16、24、32 像素那几张是坏的（2026-12-07 实测
// 腾讯文档给 .md 的图标画出来是一片乱色块），直接按目标像素画会挑中它们；36 像素往上的都好
const SCRIPT = `
ObjC.import('AppKit');
function bitmapOf(image, pixels) {
  const bitmap = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, pixels, pixels, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  const context = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(bitmap);
  context.setImageInterpolation($.NSImageInterpolationHigh);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext(context);
  image.drawInRectFromRectOperationFraction(
    $.NSMakeRect(0, 0, pixels, pixels), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1);
  $.NSGraphicsContext.restoreGraphicsState;
  return bitmap;
}
function pngOf(icon, pixels) {
  const doubled = $.NSImage.alloc.initWithSize($.NSMakeSize(pixels * 2, pixels * 2));
  doubled.addRepresentation(bitmapOf(icon, pixels * 2));
  const png = bitmapOf(doubled, pixels).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());
  return png.base64EncodedStringWithOptions(0).js;
}
function run(argv) {
  const pixels = Number(argv[0]);
  const workspace = $.NSWorkspace.sharedWorkspace;
  const files = $.NSFileManager.defaultManager;
  return JSON.stringify(argv.slice(1).map((path) => {
    const isMissing = files.attributesOfItemAtPathError($(path), null).isNil();
    return isMissing ? null : pngOf(workspace.iconForFile($(path)), pixels);
  }));
}
`;

const drawnSchema = z.array(z.string().min(1).nullable());
const MISMATCH = '取图标的命令打印的对不上这一批';

/** 取图标要的：是哪个系统、怎么跑系统命令、怎么认路径。 */
export interface IconSystem {
  readonly platform: NodeJS.Platform;
  readonly run: RunSystemCommand;
  readonly rules: PathRules;
}

/** 一批图标：去重后的图（PNG 的 base64），和每一项用第几张（给不出的是 `null`）。 */
export interface IconBatch {
  readonly images: string[];
  readonly icons: (number | null)[];
}

/** 命令打印的那段：一项一个，图或者 `null`；对不上这一批的不瞎对应。 */
function drawnIconsOf(stdout: string, count: number): (string | null)[] {
  let printed: unknown;
  try {
    printed = JSON.parse(stdout);
  } catch (error) {
    throw new Error(MISMATCH, { cause: error });
  }
  const drawn = drawnSchema.length(count).safeParse(printed);
  if (!drawn.success) {
    throw new Error(MISMATCH, { cause: drawn.error });
  }
  return drawn.data;
}

/** 同样的图只留一份：一屏几十个同一种文件，图标都一样。 */
function deduplicated(drawn: readonly (string | null)[]): IconBatch {
  const indexByImage = new Map<string, number>();
  const icons = drawn.map((image) => {
    if (image === null) {
      return null;
    }
    const known = indexByImage.get(image);
    if (known !== undefined) {
      return known;
    }
    indexByImage.set(image, indexByImage.size);
    return indexByImage.size - 1;
  });
  return { images: [...indexByImage.keys()], icons };
}

/**
 * 这些项在系统里的图标，`size` 是哪一档；跟 `paths` 一一对应，不在的是 `null`。
 * @throws `RemoteError`（`UNAVAILABLE`）：这个系统的后台还给不了时（只有 Mac 会）；（`INVALID_INPUT`）：路径不是绝对路径时
 * @throws 命令失败、超时、被取消，或者打印的对不上这一批时
 */
export async function iconsOf(
  request: { readonly paths: readonly string[]; readonly size: FsIconSize },
  system: IconSystem,
  signal: AbortSignal,
): Promise<IconBatch> {
  if (system.platform !== 'darwin') {
    throw unavailable('这台电脑的后台还给不了图标');
  }
  const paths = request.paths.map((path) => normalizeAbsolutePath(path, system.rules));
  const pixels = String(PIXELS_OF_SIZE[request.size]);
  const { stdout } = await system.run(
    OSASCRIPT,
    ['-l', 'JavaScript', '-e', SCRIPT, pixels, ...paths],
    {
      timeout: ICONS_TIMEOUT_MS,
      maxBuffer: ICONS_MAX_OUTPUT_BYTES,
      signal,
    },
  );
  return deduplicated(drawnIconsOf(stdout, paths.length));
}
