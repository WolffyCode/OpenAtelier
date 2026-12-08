import type { Mermaid } from 'mermaid';

const SVG_TYPE = 'image/svg+xml';
const DIAGRAM_ID_PREFIX = 'oa-mermaid-';

// 颜色跟 agent对话框同一套深色
const THEME = {
  background: '#262a31',
  primaryColor: '#303640',
  primaryBorderColor: '#5a6473',
  primaryTextColor: '#e6e8eb',
  secondaryColor: '#31443c',
  tertiaryColor: '#2b3038',
  lineColor: '#8b95a3',
  textColor: '#d6dbe2',
  noteBkgColor: '#3a3a2c',
  noteTextColor: '#e6e8eb',
  noteBorderColor: '#6b6640',
  fontSize: '14px',
};

/** 画好的图：能放进 `img` 的地址，和原来的宽度（像素）。 */
export interface MermaidPicture {
  readonly url: string;
  readonly width: number;
}

let diagramCount = 0;

async function loadMermaid(): Promise<Mermaid> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    look: 'classic',
    theme: 'base',
    darkMode: true,
    htmlLabels: false,
    fontFamily: 'system-ui, -apple-system, "PingFang SC", sans-serif',
    themeVariables: THEME,
  });
  return mermaid;
}

/**
 * 把 Mermaid 源码画成一张图。当图片显示而不是插进页面：图片里的脚本、外链一律不执行，样式也不会漏出来。
 * @throws 源码有错、这种图不认识时，带 Mermaid 给的原因
 */
export async function drawMermaid(source: string): Promise<MermaidPicture> {
  const mermaid = await loadMermaid();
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
