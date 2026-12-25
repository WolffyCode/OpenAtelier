/**
 * v1's interface icons, for the parts of 2.0 that keep v1's look (the composer, the conversation tree). Lucide icons
 * (`lucide/<lucide name>`, lucide-react 1.86.0, ISC; see packages/oa/NOTICE) on lucide's 24 grid, drawn as v1 drew
 * them before 0272: the line stays 1.25 screen pixels wide at any size, 1.5 from 20 pixels up. The CLI marks
 * (`cli/<cli id>`) are v1's own drawings (views/cli-icon.tsx): Claude's star keeps its brand color, Codex draws in
 * currentColor. DeepSeek's whale is DSH's own mark, in currentColor too. Any other CLI takes `lucide/bot`.
 * @module
 */
import type { SVGProps } from 'react'
import { FISH_LOGO_PATH, FISH_LOGO_VIEWBOX } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** v1's line: 1.25 screen pixels, 1.5 from 20 pixels up (v1's packages/ui/src/icons.tsx). */
const V1_LINE_PX = 1.25
const V1_LARGE_LINE_PX = 1.5
const V1_LARGE_ICON_PX = 20
const LUCIDE_GRID = 24

/**
 * The stroke width, in grid units, that draws v1's line at a size.
 * @param pixels - the size the icon is drawn at.
 * @returns the stroke width on the 24 grid.
 */
export function v1LineWidth(pixels: number): number {
  const screenPixels = pixels >= V1_LARGE_ICON_PX ? V1_LARGE_LINE_PX : V1_LINE_PX
  return screenPixels * LUCIDE_GRID / pixels
}

/** How every lucide icon is stroked. */
export const LUCIDE_ROOT: SVGProps<SVGSVGElement> = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' }

/** Claude's brand color, the same in every theme (v1 cli-icon.tsx). */
const CLAUDE_MARK_COLOR = '#d97757'
/** The same color among the steps of a conversation, mixed with the grey of their words. */
const CLAUDE_QUIET_COLOR = `color-mix(in oklab, ${CLAUDE_MARK_COLOR} 72%, var(--dsw-alias-label-secondary))`
const CLAUDE_STAR = <path d='M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4' />
const CODEX_HEXAGON = <><path d='M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z' /><path d='m9 9.5 2.6 2.5L9 14.5M13 15h2.6' /></>

/** The grid of the CLI marks. The whale is as wide as it, with the room above and below shared. */
const MARK_GRID = 24
const WHALE_SCALE = MARK_GRID / FISH_LOGO_VIEWBOX.width
const WHALE_TOP = (MARK_GRID - FISH_LOGO_VIEWBOX.height * WHALE_SCALE) / 2

/* jscpd:ignore-start */
/** v1's icons by name; spread into the one icon table in icons.tsx. */
export const V1_DRAWINGS = {
  'lucide/bug': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <>
    <path d="M8 2l2 2m6-2-2 2M9 7V6a3 3 0 0 1 6 0v1M6 13H2m16 0h4M12 20a6 6 0 0 1-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3a6 6 0 0 1-6 6v-9M3 21q0-4 4-4m10 0q4 0 4 4" />
  </> },
  'lucide/diff': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <>
    <path d="M12 3v14M5 10h14M5 21h14" />
  </> },
  'lucide/image': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <>
    <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3-3q-1.5-1.5-3 0l-9 9" />
  </> },
  minimap: { grid: 16, root: { fill: 'none' }, body: <>
    <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.2" />
    <rect x="3.6" y="4.6" width="3.2" height="2.6" rx=".6" fill="currentColor" opacity=".55" />
    <rect x="7.6" y="7.4" width="4.4" height="3.6" rx=".6" fill="currentColor" opacity=".55" />
    <rect x="6.4" y="5.6" width="5.2" height="4.4" rx="1" stroke="currentColor" strokeWidth="1.1" />
  </> },
  // Two folders trading places, as large as lucide's search beside it.
  'folder-switch': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <>
    <path transform='translate(0 -.6)' d='M3 4.7a1 1 0 0 1 1-1h2l1.3 1.5h3.2a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z' />
    <path transform='translate(9.5 9.9)' d='M3 4.7a1 1 0 0 1 1-1h2l1.3 1.5h3.2a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z' />
    <path d='M14.5 5.2h1.6a2.2 2.2 0 0 1 2.2 2.2v2.8M16.2 8.2l2.1 2.1 2.1-2.1' />
    <path d='M9.5 19H7.9a2.2 2.2 0 0 1-2.2-2.2V14M7.8 16l-2.1-2.1L3.6 16' />
  </> },
  'lucide/activity': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2' /></> },
  'lucide/app-window': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect x='2' y='4' width='20' height='16' rx='2' /><path d='M14 4v4' /><path d='M18 4v4' /><path d='M2 8h20' /></> },
  'lucide/archive': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='20' height='5' x='2' y='3' rx='1' /><path d='M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8' /><path d='M10 12h4' /></> },
  'lucide/archive-restore': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 13v8' /><path d='M20 8v11a2 2 0 01-2 2h-2' /><path d='M4 8v11a2 2 0 002 2h2' /><path d='m9 16 3-3 3 3' /><rect x='2' y='3' width='20' height='5' rx='1' /></> },
  'lucide/arrow-left': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m12 19-7-7 7-7' /><path d='M19 12H5' /></> },
  'lucide/arrow-up': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m5 12 7-7 7 7' /><path d='M12 19V5' /></> },
  'lucide/arrow-up-down': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m21 16-4 4-4-4' /><path d='M17 20V4' /><path d='m3 8 4-4 4 4' /><path d='M7 4v16' /></> },
  'lucide/bot': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 8V4H8' /><rect width='16' height='12' x='4' y='8' rx='2' /><path d='M2 14h2' /><path d='M20 14h2' /><path d='M15 13v2' /><path d='M9 13v2' /></> },
  'lucide/book-open': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 7v14' /><path d='M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z' /></> },
  'lucide/brush': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m11 10 3 3' /><path d='M6.5 21A3.5 3.5 0 1 0 3 17.5a2.62 2.62 0 0 1-.708 1.792A1 1 0 0 0 3 21z' /><path d='M9.969 17.031 21.378 5.624a1 1 0 0 0-3.002-3.002L6.967 14.031' /></> },
  'lucide/chart-column': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M3 3v16a2 2 0 0 0 2 2h16' /><path d='M18 17V9' /><path d='M13 17V5' /><path d='M8 17v-3' /></> },
  'lucide/check': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M20 6 9 17l-5-5' /></> },
  'lucide/chevron-down': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m6 9 6 6 6-6' /></> },
  'lucide/chevron-left': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m15 18-6-6 6-6' /></> },
  'lucide/chevron-right': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m9 18 6-6-6-6' /></> },
  'lucide/chevrons-up-down': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m7 15 5 5 5-5' /><path d='m7 9 5-5 5 5' /></> },
  'lucide/circle-check': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='12' r='10' /><path d='m16 9-5.5 5.5L8 12' /></> },
  'lucide/clock': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='12' r='10' /><path d='M12 6v6l4 2' /></> },
  'lucide/cloud': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9' /></> },
  'lucide/code': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m16 18 6-6-6-6' /><path d='m8 6-6 6 6 6' /></> },
  'lucide/columns-3': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='18' height='18' x='3' y='3' rx='2' /><path d='M9 3v18' /><path d='M15 3v18' /></> },
  'lucide/contrast': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='12' r='10' /><path d='M12 18a6 6 0 0 0 0-12z' /></> },
  'lucide/copy': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='14' height='14' x='8' y='8' rx='2' ry='2' /><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' /></> },
  'lucide/cpu': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 20v2' /><path d='M12 2v2' /><path d='M17 20v2' /><path d='M17 2v2' /><path d='M2 12h2' /><path d='M2 17h2' /><path d='M2 7h2' /><path d='M20 12h2' /><path d='M20 17h2' /><path d='M20 7h2' /><path d='M7 20v2' /><path d='M7 2v2' /><rect x='4' y='4' width='16' height='16' rx='2' /><rect x='8' y='8' width='8' height='8' rx='1' /></> },
  'lucide/download': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 15V3' /><path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' /><path d='m7 10 5 5 5-5' /></> },
  'lucide/ellipsis': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='12' r='1' /><circle cx='19' cy='12' r='1' /><circle cx='5' cy='12' r='1' /></> },
  'lucide/eye': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0' /><circle cx='12' cy='12' r='3' /></> },
  'lucide/eye-off': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49' /><path d='M14.084 14.158a3 3 0 0 1-4.242-4.242' /><path d='M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143' /><path d='m2 2 20 20' /></> },
  'lucide/file-down': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' /><path d='M14 2v5a1 1 0 0 0 1 1h5' /><path d='M12 18v-6' /><path d='m9 15 3 3 3-3' /></> },
  'lucide/file-text': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z' /><path d='M14 2v5a1 1 0 0 0 1 1h5' /><path d='M10 9H8' /><path d='M16 13H8' /><path d='M16 17H8' /></> },
  'lucide/folder': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' /></> },
  'lucide/folder-open': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2' /></> },
  'lucide/folder-plus': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 10v6' /><path d='M9 13h6' /><path d='M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' /></> },
  'lucide/git-branch': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M15 6a9 9 0 0 0-9 9V3' /><circle cx='18' cy='6' r='3' /><circle cx='6' cy='18' r='3' /></> },
  'lucide/git-fork': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='18' r='3' /><circle cx='6' cy='6' r='3' /><circle cx='18' cy='6' r='3' /><path d='M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9' /><path d='M12 12v3' /></> },
  'lucide/grid-2x2-plus': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 3v17a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1H3' /><path d='M16 19h6' /><path d='M19 22v-6' /></> },
  'lucide/grip-vertical': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='9' cy='12' r='1' /><circle cx='9' cy='5' r='1' /><circle cx='9' cy='19' r='1' /><circle cx='15' cy='12' r='1' /><circle cx='15' cy='5' r='1' /><circle cx='15' cy='19' r='1' /></> },
  'lucide/hard-drive': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M10 16h.01' /><path d='M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z' /><path d='M21.946 12.013H2.054' /><path d='M6 16h.01' /></> },
  'lucide/house': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8' /><path d='M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' /></> },
  'lucide/info': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='12' r='10' /><path d='M12 16v-4' /><path d='M12 8h.01' /></> },
  'lucide/keyboard': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M10 8h.01' /><path d='M12 12h.01' /><path d='M14 8h.01' /><path d='M16 12h.01' /><path d='M18 8h.01' /><path d='M6 8h.01' /><path d='M7 16h10' /><path d='M8 12h.01' /><rect width='20' height='16' x='2' y='4' rx='2' /></> },
  'lucide/laptop': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z' /><path d='M20.054 15.987H3.946' /></> },
  'lucide/layout-grid': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='7' height='7' x='3' y='3' rx='1' /><rect width='7' height='7' x='14' y='3' rx='1' /><rect width='7' height='7' x='14' y='14' rx='1' /><rect width='7' height='7' x='3' y='14' rx='1' /></> },
  'lucide/list': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M3 5h.01' /><path d='M3 12h.01' /><path d='M3 19h.01' /><path d='M8 5h13' /><path d='M8 12h13' /><path d='M8 19h13' /></> },
  'lucide/list-tree': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M8 5h13' /><path d='M13 12h8' /><path d='M13 19h8' /><path d='M3 10a2 2 0 0 0 2 2h3' /><path d='M3 5v12a2 2 0 0 0 2 2h3' /></> },
  'lucide/lock': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='18' height='11' x='3' y='11' rx='2' ry='2' /><path d='M7 11V7a5 5 0 0 1 10 0v4' /></> },
  'lucide/message-square': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z' /></> },
  'lucide/messages-square': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' /><path d='M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1' /></> },
  'lucide/monitor': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='20' height='14' x='2' y='3' rx='2' /><line x1='8' x2='16' y1='21' y2='21' /><line x1='12' x2='12' y1='17' y2='21' /></> },
  'lucide/pin': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 17v5' /><path d='M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' /></> },
  'lucide/pin-off': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 17v5' /><path d='M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89' /><path d='m2 2 20 20' /><path d='M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11' /></> },
  'lucide/link': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' /><path d='M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' /></> },
  'lucide/plus': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M5 12h14' /><path d='M12 5v14' /></> },
  'lucide/globe': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='12' r='10' /><path d='M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20' /><path d='M2 12h20' /></> },
  'lucide/plug': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 22v-5' /><path d='M15 8V2' /><path d='M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z' /><path d='M9 8V2' /></> },
  'lucide/puzzle': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z' /></> },
  'lucide/rotate-ccw': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' /><path d='M3 3v5h5' /></> },
  'lucide/moon': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401' /></> },
  'lucide/sun': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='12' cy='12' r='4' /><path d='M12 2v2' /><path d='M12 20v2' /><path d='m4.93 4.93 1.41 1.41' /><path d='m17.66 17.66 1.41 1.41' /><path d='M2 12h2' /><path d='M20 12h2' /><path d='m6.34 17.66-1.41 1.41' /><path d='m19.07 4.93-1.41 1.41' /></> },
  'lucide/search': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m21 21-4.34-4.34' /><circle cx='11' cy='11' r='8' /></> },
  'lucide/settings': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915' /><circle cx='12' cy='12' r='3' /></> },
  'lucide/settings-2': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M14 17H5' /><path d='M19 7h-9' /><circle cx='17' cy='17' r='3' /><circle cx='7' cy='7' r='3' /></> },
  'lucide/share-2': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><circle cx='18' cy='5' r='3' /><circle cx='6' cy='12' r='3' /><circle cx='18' cy='19' r='3' /><path d='M8.59 13.51 15.42 17.49' /><path d='M15.41 6.51 8.59 10.49' /></> },
  'lucide/shield': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z' /></> },
  'lucide/shield-alert': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z' /><path d='M12 8v4' /><path d='M12 16h.01' /></> },
  'lucide/shield-check': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z' /><path d='m9 12 2 2 4-4' /></> },
  'lucide/sliders-horizontal': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M10 5H3' /><path d='M12 19H3' /><path d='M14 3v4' /><path d='M16 17v4' /><path d='M21 12h-9' /><path d='M21 19h-5' /><path d='M21 5h-7' /><path d='M8 10v4' /><path d='M8 12H3' /></> },
  'lucide/sparkles': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z' /><path d='M20 2v4' /><path d='M22 4h-4' /><circle cx='4' cy='20' r='2' /></> },
  'lucide/square': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='18' height='18' x='3' y='3' rx='2' /></> },
  'lucide/square-check': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='18' height='18' x='3' y='3' rx='2' /><path d='m16 9-5.5 5.5L8 12' /></> },
  'lucide/square-pen': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' /><path d='M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z' /></> },
  'lucide/square-terminal': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m7 11 2-2-2-2' /><path d='M11 13h4' /><rect width='18' height='18' x='3' y='3' rx='2' ry='2' /></> },
  'lucide/tag': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z' /><circle cx='7.5' cy='7.5' r='.5' fill='currentColor' /></> },
  'lucide/terminal': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M12 19h8' /><path d='m4 17 6-6-6-6' /></> },
  'lucide/triangle-alert': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' /><path d='M12 9v4' /><path d='M12 17h.01' /></> },
  'lucide/user': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2' /><circle cx='12' cy='7' r='4' /></> },
  'lucide/users': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' /><path d='M16 3.128a4 4 0 0 1 0 7.744' /><path d='M22 21v-2a4 4 0 0 0-3-3.87' /><circle cx='9' cy='7' r='4' /></> },
  'lucide/workflow': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><rect width='8' height='8' x='3' y='3' rx='2' /><path d='M7 11v4a2 2 0 0 0 2 2h4' /><rect width='8' height='8' x='13' y='13' rx='2' /></> },
  'lucide/x': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M18 6 6 18' /><path d='m6 6 12 12' /></> },
  'lucide/zap': { grid: 24, root: LUCIDE_ROOT, lineWidth: v1LineWidth, body: <><path d='M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z' /></> },

  'cli/claude': {
    grid: 24,
    root: { fill: 'none', stroke: CLAUDE_MARK_COLOR, strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
    body: CLAUDE_STAR,
  },
  // Among the steps of a conversation the two drawn marks are as thin as the step icons, and the star less bright.
  'cli/claude-quiet': {
    grid: 24,
    root: { fill: 'none', stroke: CLAUDE_QUIET_COLOR, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
    body: CLAUDE_STAR,
  },
  'cli/codex-quiet': {
    grid: 24,
    root: { fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' },
    body: CODEX_HEXAGON,
  },
  'cli/deepseek': {
    grid: MARK_GRID, root: { fill: 'currentColor' },
    body: <path transform={`translate(0 ${String(WHALE_TOP)}) scale(${String(WHALE_SCALE)})`} d={FISH_LOGO_PATH} />,
  },
  'cli/codex': {
    grid: 24,
    root: { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' },
    body: CODEX_HEXAGON,
  },
} as const
/* jscpd:ignore-end */
