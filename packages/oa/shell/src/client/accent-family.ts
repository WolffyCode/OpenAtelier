/**
 * The accent family (主人 12-19: the interface's colors go with the canvas color): from one canvas color, the four
 * colors the accent is drawn in. Each promises its contrast (正文 4.5:1), and picking light or dark words on a fill
 * takes WCAG luminance, which CSS cannot compute; so the rule is here, and the theme mixes the soft tints and glows from
 * the tone in CSS.
 * @module
 */

/** One sRGB color, each channel 0～1. */
interface Rgb {
  readonly red: number
  readonly green: number
  readonly blue: number
}

/** One OKLCH color: lightness 0～1, chroma, hue in radians. */
interface Oklch {
  readonly lightness: number
  readonly chroma: number
  readonly hue: number
}

/** The colors the accent is drawn in, each `#rrggbb`. */
export interface AccentFamily {
  /** Lines, rings, marks and accent words on the interface's grounds: focus rings, the caret, checks, unread dots. */
  readonly tone: string
  /** The primary button's fill. */
  readonly fill: string
  /** The primary button's fill under the pointer. */
  readonly fillHover: string
  /** The words on the fill and on its hover. */
  readonly words: string
}

/** The lightest ground the tone is drawn on: a popup's, the canvas's (令牌.css --bg-popup). */
const TONE_GROUND = '#26282c'
const LIGHT_WORDS = '#ffffff'
/** The darkest ground's color (令牌.css --bg-card), as the dark words on a light fill. */
const DARK_WORDS = '#191a1c'
/** Body text's least contrast (WCAG AA). */
const TEXT_CONTRAST = 4.5
/** What the tone keeps on its ground, and a hover with its words: a little over body text's, so rounding to 8 bits cannot take it under. */
const KEPT_CONTRAST = 4.6
/** A fill pressed darker for light words keeps this much, so its hover can lighten and still keep KEPT_CONTRAST. */
const PRESSED_FILL_CONTRAST = 5
/** How much lighter a fill with dark words is under the pointer: dark words only gain on it. */
const DARK_WORDS_HOVER_LIFT = 0.04
/** One step of lightness while looking for the color that keeps a contrast. */
const LIGHTNESS_STEP = 0.002
/** One step of chroma given up to bring a color into sRGB. */
const CHROMA_STEP = 0.002
/** How far outside 0～1 a channel may be before it counts as outside sRGB: the float error of the conversions. */
const GAMUT_SLACK = 1e-6
const HEX_RADIX = 16
const CHANNEL_MAX = 255
const HEX_COLOR = /^#[\da-f]{6}$/iu

// sRGB transfer (IEC 61966-2-1).
const SRGB_LINEAR_KNEE = 0.04045
const SRGB_ENCODED_KNEE = 0.0031308
const SRGB_LINEAR_SLOPE = 12.92
const SRGB_OFFSET = 0.055
const SRGB_GAMMA = 2.4
// WCAG 2 relative luminance and contrast.
const LUMINANCE_WEIGHTS = { red: 0.2126, green: 0.7152, blue: 0.0722 } as const
const CONTRAST_FLARE = 0.05

/**
 * Read `#rrggbb`.
 * @param hex - the color.
 * @returns its channels.
 */
function parseHex(hex: string): Rgb {
  if (!HEX_COLOR.test(hex)) {
    throw /* plain-error: Only a palette or conversion bug can produce invalid hex. */ new TypeError(`accent family: ${hex} is not #rrggbb`)
  }
  const channel = (start: number) => Number.parseInt(hex.slice(start, start + 2), HEX_RADIX) / CHANNEL_MAX
  return { red: channel(1), green: channel(3), blue: channel(5) }
}

/**
 * Write `#rrggbb`, each channel rounded to 8 bits.
 * @param color - channels already in 0～1.
 * @returns the color.
 */
function toHex(color: Rgb): string {
  const channel = (value: number) => Math.round(value * CHANNEL_MAX).toString(HEX_RADIX).padStart(2, '0')
  return `#${channel(color.red)}${channel(color.green)}${channel(color.blue)}`
}

function toLinear(encoded: number): number {
  if (encoded <= SRGB_LINEAR_KNEE) return encoded / SRGB_LINEAR_SLOPE
  return ((encoded + SRGB_OFFSET) / (1 + SRGB_OFFSET)) ** SRGB_GAMMA
}

function toEncoded(linear: number): number {
  if (linear <= SRGB_ENCODED_KNEE) return linear * SRGB_LINEAR_SLOPE
  return (1 + SRGB_OFFSET) * linear ** (1 / SRGB_GAMMA) - SRGB_OFFSET
}

function relativeLuminance(hex: string): number {
  const color = parseHex(hex)
  return LUMINANCE_WEIGHTS.red * toLinear(color.red)
    + LUMINANCE_WEIGHTS.green * toLinear(color.green)
    + LUMINANCE_WEIGHTS.blue * toLinear(color.blue)
}

/**
 * WCAG 2 contrast between two colors.
 * @param first - one color, `#rrggbb`.
 * @param second - the other.
 * @returns 1～21, the same either way round.
 */
export function contrastRatio(first: string, second: string): number {
  const lighter = Math.max(relativeLuminance(first), relativeLuminance(second))
  const darker = Math.min(relativeLuminance(first), relativeLuminance(second))
  return (lighter + CONTRAST_FLARE) / (darker + CONTRAST_FLARE)
}

// OKLab (Björn Ottosson, 2020): linear sRGB → LMS → OKLab and back.
function toOklch(hex: string): Oklch {
  const encoded = parseHex(hex)
  const red = toLinear(encoded.red)
  const green = toLinear(encoded.green)
  const blue = toLinear(encoded.blue)
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
  const lightness = 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short
  const greenRed = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short
  const blueYellow = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short
  return { lightness, chroma: Math.hypot(greenRed, blueYellow), hue: Math.atan2(blueYellow, greenRed) }
}

function linearFromOklch(color: Oklch): Rgb {
  const greenRed = color.chroma * Math.cos(color.hue)
  const blueYellow = color.chroma * Math.sin(color.hue)
  const long = (color.lightness + 0.3963377774 * greenRed + 0.2158037573 * blueYellow) ** 3
  const medium = (color.lightness - 0.1055613458 * greenRed - 0.0638541728 * blueYellow) ** 3
  const short = (color.lightness - 0.0894841775 * greenRed - 1.291485548 * blueYellow) ** 3
  return {
    red: 4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    green: -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    blue: -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  }
}

function isInGamut(linear: Rgb): boolean {
  return [linear.red, linear.green, linear.blue].every(channel => channel >= -GAMUT_SLACK && channel <= 1 + GAMUT_SLACK)
}

/**
 * The color at a lightness, its hue kept; chroma is given up only as far as sRGB needs, as CSS maps a color into gamut.
 * @param color - where the hue and chroma come from.
 * @param lightness - the OKLCH lightness wanted.
 * @returns `#rrggbb`.
 */
function atLightness(color: Oklch, lightness: number): string {
  let chroma = color.chroma
  let linear = linearFromOklch({ ...color, lightness, chroma })
  while (!isInGamut(linear) && chroma > 0) {
    chroma = Math.max(0, chroma - CHROMA_STEP)
    linear = linearFromOklch({ ...color, lightness, chroma })
  }
  const clamp = (channel: number) => Math.min(1, Math.max(0, toEncoded(Math.min(1, Math.max(0, channel)))))
  return toHex({ red: clamp(linear.red), green: clamp(linear.green), blue: clamp(linear.blue) })
}

/**
 * Walk a color's lightness a step at a time until it keeps a promise.
 * @param hex - where to start; returned as it is when it keeps the promise already.
 * @param keeps - the promise.
 * @param step - the lightness each step adds; negative darkens.
 * @returns the first color, from the start, that keeps it.
 */
function walkUntil(hex: string, keeps: (candidate: string) => boolean, step: number): string {
  const start = toOklch(hex)
  let lightness = start.lightness
  let candidate = hex
  while (!keeps(candidate)) {
    lightness += step
    candidate = atLightness(start, lightness)
  }
  return candidate
}

/**
 * The lightest color above a fill that still keeps a contrast with its words: the fill's hover.
 * @param fill - the fill.
 * @param words - the words on it.
 * @returns the hover.
 */
function lightestKeeping(fill: string, words: string): string {
  const start = toOklch(fill)
  let lightness = start.lightness
  let hover = fill
  for (;;) {
    const lighter = atLightness(start, lightness + LIGHTNESS_STEP)
    if (contrastRatio(lighter, words) < KEPT_CONTRAST) return hover
    lightness += LIGHTNESS_STEP
    hover = lighter
  }
}

/**
 * The colors the accent is drawn in for one canvas color.
 * - tone: the canvas color, lightened only as far as it needs to keep 4.6:1 on the lightest ground;
 *   hue and chroma stay.
 * - fill and words: the canvas color as it is with whichever of light and dark words keeps more contrast, when that one
 *   keeps 4.5:1; when neither does (blue, purple, rose), light words on the color pressed darker.
 * - fillHover: lighter, as far as the words still keep their contrast.
 * @param canvasColor - the canvas color, `#rrggbb`.
 * @returns the family.
 */
export function accentFamilyOf(canvasColor: string): AccentFamily {
  const tone = walkUntil(canvasColor, candidate => contrastRatio(candidate, TONE_GROUND) >= KEPT_CONTRAST, LIGHTNESS_STEP)
  const onLight = contrastRatio(canvasColor, LIGHT_WORDS)
  const onDark = contrastRatio(canvasColor, DARK_WORDS)
  if (Math.max(onLight, onDark) >= TEXT_CONTRAST) {
    const words = onLight >= onDark ? LIGHT_WORDS : DARK_WORDS
    const start = toOklch(canvasColor)
    const fillHover = words === DARK_WORDS
      ? atLightness(start, start.lightness + DARK_WORDS_HOVER_LIFT)
      : lightestKeeping(canvasColor, words)
    return { tone, fill: canvasColor, fillHover, words }
  }
  const fill = walkUntil(canvasColor, candidate => contrastRatio(candidate, LIGHT_WORDS) >= PRESSED_FILL_CONTRAST, -LIGHTNESS_STEP)
  return { tone, fill, fillHover: lightestKeeping(fill, LIGHT_WORDS), words: LIGHT_WORDS }
}
