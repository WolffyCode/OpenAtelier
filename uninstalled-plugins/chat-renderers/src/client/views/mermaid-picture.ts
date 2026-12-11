import type { ResolvedAppearance } from '@openatelier/sdk';
import type { Mermaid } from 'mermaid';

const SVG_TYPE = 'image/svg+xml';
const DIAGRAM_ID_PREFIX = 'oa-mermaid-';

// 一种颜色读回来的四个通道：红、绿、蓝、不透明度
const CHANNELS = 4;
const OPAQUE = 255;
const HEX = 16;
const BYTE_DIGITS = 2;
// 先填成透明：解析不了的颜色不会沿用上一次的
const UNPARSED = 'transparent';

/** 画图用的主题：Mermaid 要的颜色变量（都是解析好的颜色）、字体、字号，和是不是深色。 */
export interface MermaidTheme {
  readonly isDark: boolean;
  readonly fontFamily: string;
  readonly variables: Readonly<Record<string, string>>;
}

let colorProbe: CanvasRenderingContext2D | null = null;

/**
 * 一个 CSS 颜色（令牌的值可能是 color-mix 混出来的、带透明度的）交给浏览器解析，读回成 `#rrggbb`（不透明）
 * 或 `#rrggbbaa`：Mermaid 自己只认得几种老写法，还要拿它们调深调浅。解析不了的是全透明。
 */
function resolvedColor(css: string): string {
  colorProbe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (colorProbe === null) {
    return css;
  }
  colorProbe.clearRect(0, 0, 1, 1);
  colorProbe.fillStyle = UNPARSED;
  colorProbe.fillStyle = css;
  colorProbe.fillRect(0, 0, 1, 1);
  const channels = Array.from(colorProbe.getImageData(0, 0, 1, 1).data.subarray(0, CHANNELS));
  const alpha = channels.at(-1) ?? OPAQUE;
  const kept = alpha === OPAQUE ? channels.slice(0, -1) : channels;
  return `#${kept.map((value) => value.toString(HEX).padStart(BYTE_DIGITS, '0')).join('')}`;
}

function mix(color: string, percent: number, base: string): string {
  return `color-mix(in srgb, ${color} ${String(percent)}%, ${base})`;
}

// 节点、注释框比面板亮一点（浅色下是白的）；强调的那种带一点绿，注释带一点黄，跟原来深色下的样子一样
const SECONDARY_TINT = 16;
const NOTE_TINT = 16;
const NOTE_BORDER_TINT = 45;

/** 按现在的外观定 Mermaid 的颜色、字体和字号（需求 0139）：图画在面板上，底跟面板一样。 */
export function mermaidThemeOf(appearance: ResolvedAppearance): MermaidTheme {
  const { colors } = appearance.theme;
  const variables = {
    background: colors['code-surface'],
    primaryColor: colors.island,
    primaryBorderColor: colors.outline,
    primaryTextColor: colors.fg,
    secondaryColor: mix(colors['accent-bright'], SECONDARY_TINT, colors.island),
    tertiaryColor: colors['code-gap'],
    lineColor: colors['fg-muted'],
    textColor: colors.fg,
    noteBkgColor: mix(colors.warning, NOTE_TINT, colors.island),
    noteTextColor: colors.fg,
    noteBorderColor: mix(colors.warning, NOTE_BORDER_TINT, colors.island),
  };
  return {
    isDark: appearance.kind === 'dark',
    fontFamily: appearance.fonts.ui,
    variables: {
      ...Object.fromEntries(
        Object.entries(variables).map(([name, value]) => [name, resolvedColor(value)]),
      ),
      fontSize: `${String(appearance.text.content)}px`,
    },
  };
}

/** 画好的图：能放进 `img` 的地址，和原来的宽度（像素）。 */
export interface MermaidPicture {
  readonly url: string;
  readonly width: number;
}

let diagramCount = 0;

async function loadMermaid(theme: MermaidTheme): Promise<Mermaid> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    look: 'classic',
    theme: 'base',
    darkMode: theme.isDark,
    htmlLabels: false,
    fontFamily: theme.fontFamily,
    themeVariables: theme.variables,
  });
  return mermaid;
}

/**
 * 把 Mermaid 源码按给的主题画成一张图。当图片显示而不是插进页面：图片里的脚本、外链一律不执行，样式也不会漏出来；
 * 也因此页面的 CSS 变量进不去，颜色要先按主题算好（{@link mermaidThemeOf}），换主题时重画。
 * @throws 源码有错、这种图不认识时，带 Mermaid 给的原因
 */
export async function drawMermaid(source: string, theme: MermaidTheme): Promise<MermaidPicture> {
  const mermaid = await loadMermaid(theme);
  diagramCount += 1;
  const { svg } = await mermaid.render(`${DIAGRAM_ID_PREFIX}${diagramCount}`, source);
  const image = new DOMParser().parseFromString(svg, SVG_TYPE).documentElement;
  // 它写的是宽 100%，当图片时没有自己的大小；按画布的尺寸定死
  const [, , width = '', height = ''] = (image.getAttribute('viewBox') ?? '').split(/[\s,]+/u);
  image.setAttribute('width', width);
  image.setAttribute('height', height);
  image.removeAttribute('style');
  const markup = new XMLSerializer().serializeToString(image);
  const url = `data:${SVG_TYPE};charset=utf-8,${encodeURIComponent(markup)}`;
  return { url, width: Number(width) };
}
