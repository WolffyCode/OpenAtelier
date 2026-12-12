import type { CSSProperties, ReactNode, SVGProps } from 'react';
import { DEFAULT_GLYPH, GEAR_HOLE, GEAR_OUTLINE, GLYPHS, type GlyphLayers } from './icon-glyphs.ts';
import styles from './icons.module.css';

/**
 * 甲图标的三种画法（需求 0272，图标规范第 3 节）：
 * - `flat` 简化版：一个颜色的线（`currentColor`），不渐变、不投影。卡片顶部栏、页签、卡里、列表、菜单、设置都用它；
 * - `full` 完整版：银色渐变线、外形里一层浅白、底下一点投影，⋯ 和握把是银色小珠子，齿轮是实心的银色件。只用在浮在画布上的
 *   外壳（浮岛、侧边栏）；
 * - `tile` 方块版：白线、30% 的白面、一点投影，画在彩色方块上（画布方块、卡片类型方块）。
 */
export type IconVariant = 'flat' | 'full' | 'tile';

const DEFAULT_ICON_SIZE = 16;
const GRID_SIZE = 24;
const VIEW_BOX = `0 0 ${GRID_SIZE} ${GRID_SIZE}`;
// 线宽按屏幕像素算，不跟着图标缩放：12～18 一样粗，20 以上加粗；方块版的白线略细（图标规范第 2 节）
const LARGE_ICON_SIZE = 20;
const STROKE_PX = 1.5;
const LARGE_STROKE_PX = 1.75;
const TILE_STROKE_PX = 1.35;
// 完整版齿轮：实心件的描边把齿尖修圆，孔边一圈暗线
const GEAR_BODY_STROKE_PX = 0.7;
const GEAR_HOLE_STROKE_PX = 0.8;
// 齿轮的外形和孔一起填，孔按奇偶规则挖空；设置开着时外壳经 data-part 把它涂白
const GEAR_BODY_ATTRIBUTES: SVGProps<SVGPathElement> = {
  d: GEAR_OUTLINE + GEAR_HOLE,
  fillRule: 'evenodd',
  ['data-part' as string]: 'gear-body',
};

function iconClassOf(variantClass: string | undefined): string {
  return [styles.icon, variantClass].filter((name) => name !== undefined).join(' ');
}

const ICON_CLASS: Readonly<Record<IconVariant, string>> = {
  flat: iconClassOf(styles.flat),
  full: iconClassOf(styles.full),
  tile: iconClassOf(styles.tile),
};

/** 有没有这个名字的图标。 */
export function hasIcon(name: string): boolean {
  return Object.hasOwn(GLYPHS, name);
}

function strokePxOf(variant: IconVariant, size: number): number {
  if (size >= LARGE_ICON_SIZE) {
    return LARGE_STROKE_PX;
  }
  return variant === 'tile' ? TILE_STROKE_PX : STROKE_PX;
}

/** 完整版的齿轮：不是线，是一块带孔的银色实心件。 */
function SolidGear(props: { readonly unit: number }): ReactNode {
  return (
    <>
      <path
        className={styles.gearBody}
        {...GEAR_BODY_ATTRIBUTES}
        strokeWidth={GEAR_BODY_STROKE_PX * props.unit}
      />
      <path
        className={styles.gearHoleEdge}
        d={GEAR_HOLE}
        strokeWidth={GEAR_HOLE_STROKE_PX * props.unit}
      />
    </>
  );
}

function GlyphPaths(props: {
  readonly glyph: GlyphLayers;
  readonly strokeWidth: number;
}): ReactNode {
  const { glyph, strokeWidth } = props;
  const strokes = [glyph.outline, glyph.detail, glyph.line].filter(
    (path): path is string => path !== undefined,
  );
  return (
    <>
      {glyph.outline === undefined ? null : <path className={styles.face} d={glyph.outline} />}
      {strokes.map((path) => (
        <path key={path} className={styles.stroke} d={path} strokeWidth={strokeWidth} />
      ))}
      {glyph.dot === undefined ? null : <path className={styles.dot} d={glyph.dot} />}
      {glyph.bead === undefined ? null : <path className={styles.bead} d={glyph.bead} />}
    </>
  );
}

/**
 * 按名字画一个甲图标，默认简化版。名字不认识时画默认图标（空的圆角方块），在 `data-missing-icon` 上标出名字；认识的在
 * `data-icon` 上写名字。完整版要页面上挂着 {@link IconDefs}。
 */
export function Icon(props: {
  readonly name: string;
  readonly size?: number;
  readonly variant?: IconVariant;
}): ReactNode {
  const size = props.size ?? DEFAULT_ICON_SIZE;
  const variant = props.variant ?? 'flat';
  // 先问 hasIcon：toString、constructor 这类原型链上的名字不算认识的图标
  const glyph = hasIcon(props.name) ? GLYPHS[props.name] : undefined;
  const unit = GRID_SIZE / size;
  const isSolidGear = props.name === 'gear' && variant === 'full';
  const nameAttribute =
    glyph === undefined ? { 'data-missing-icon': props.name } : { 'data-icon': props.name };
  return (
    <svg
      className={ICON_CLASS[variant]}
      width={size}
      height={size}
      viewBox={VIEW_BOX}
      aria-hidden
      {...nameAttribute}
    >
      {isSolidGear ? (
        <SolidGear unit={unit} />
      ) : (
        <GlyphPaths glyph={glyph ?? DEFAULT_GLYPH} strokeWidth={strokePxOf(variant, size) * unit} />
      )}
    </svg>
  );
}

// 完整版和带数字的框用的渐变、遮罩：页面上只挂一份（IconDefs），按 id 引用；颜色都是外观令牌
const DEF_IDS = {
  line: 'oa-icon-line',
  frameLine: 'oa-icon-frame-line',
  bead: 'oa-icon-bead',
  card: 'oa-icon-card',
  cardBack: 'oa-icon-card-back',
  bar: 'oa-icon-bar',
  violet: 'oa-icon-violet',
  amber: 'oa-icon-amber',
  map: 'oa-icon-map',
  view: 'oa-icon-view',
  viewOn: 'oa-icon-view-on',
  stackMask: 'oa-icon-stack-mask',
} as const;

function urlOf(id: string): string {
  return `url(#${id})`;
}

/** 一条竖向渐变：`from`、`to` 是图标坐标里的 y（跟着图标的格子走，不跟着每条线自己的外接框走），两端各一个令牌。 */
interface VerticalGradientSpec {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly top: string;
  readonly bottom: string;
}

const VERTICAL_GRADIENTS: readonly VerticalGradientSpec[] = [
  { id: DEF_IDS.line, from: 3, to: 21, top: 'icon-line-top', bottom: 'icon-line-bottom' },
  { id: DEF_IDS.frameLine, from: 0, to: 16, top: 'icon-line-top', bottom: 'icon-line-bottom' },
  { id: DEF_IDS.card, from: 1, to: 15.5, top: 'icon-card-top', bottom: 'icon-card-bottom' },
  {
    id: DEF_IDS.cardBack,
    from: 1,
    to: 12,
    top: 'icon-card-back-top',
    bottom: 'icon-card-back-bottom',
  },
  { id: DEF_IDS.bar, from: 0.5, to: 5, top: 'icon-bar-top', bottom: 'icon-bar-bottom' },
  {
    id: DEF_IDS.violet,
    from: 0.5,
    to: 4,
    top: 'icon-bar-violet-top',
    bottom: 'icon-bar-violet-bottom',
  },
  {
    id: DEF_IDS.amber,
    from: 3.5,
    to: 7,
    top: 'icon-bar-amber-top',
    bottom: 'icon-bar-amber-bottom',
  },
  { id: DEF_IDS.map, from: 0, to: 16, top: 'icon-map-top', bottom: 'icon-map-bottom' },
  { id: DEF_IDS.view, from: 4, to: 9.5, top: 'icon-view-top', bottom: 'icon-view-bottom' },
  {
    id: DEF_IDS.viewOn,
    from: 4,
    to: 9.5,
    top: 'icon-view-on-top',
    bottom: 'icon-view-on-bottom',
  },
];

const USER_SPACE = 'userSpaceOnUse';
const GRADIENT_TOP = 0;
const GRADIENT_BOTTOM = 1;
// 珠子：径向渐变，左上亮、中间银、边上暗
const BEAD_ATTRIBUTES: SVGProps<SVGRadialGradientElement> = {
  id: DEF_IDS.bead,
  cx: 0.36,
  cy: 0.3,
  r: 0.8,
};
const BEAD_MIDDLE = 0.55;

function stopStyle(token: string): CSSProperties {
  return { stopColor: `var(--oa-${token})` };
}

function VerticalGradient(props: { readonly spec: VerticalGradientSpec }): ReactNode {
  const { spec } = props;
  return (
    <linearGradient
      id={spec.id}
      gradientUnits={USER_SPACE}
      x1={0}
      y1={spec.from}
      x2={0}
      y2={spec.to}
    >
      <stop offset={GRADIENT_TOP} style={stopStyle(spec.top)} />
      <stop offset={GRADIENT_BOTTOM} style={stopStyle(spec.bottom)} />
    </linearGradient>
  );
}

// 带数字的框（22 × 16，1:1 像素）都是软件图标 1A 的小卡
const FRAME_PATHS = {
  card: 'M4.25.75h13.5a3.5 3.5 0 0 1 3.5 3.5v7.5a3.5 3.5 0 0 1-3.5 3.5H4.25a3.5 3.5 0 0 1-3.5-3.5v-7.5a3.5 3.5 0 0 1 3.5-3.5Z',
  cardTitle: 'M4.25.75h13.5a3.5 3.5 0 0 1 3.5 3.5v.5H.75v-.5a3.5 3.5 0 0 1 3.5-3.5Z',
  back: 'M6.75.75h11.5a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3H6.75a3 3 0 0 1-3-3V3.75a3 3 0 0 1 3-3Z',
  backTitle: 'M6.75.75h11.5a3 3 0 0 1 3 3H3.75a3 3 0 0 1 3-3Z',
  front: 'M3.75 3.75h11.5a3 3 0 0 1 3 3v5.5a3 3 0 0 1-3 3H3.75a3 3 0 0 1-3-3V6.75a3 3 0 0 1 3-3Z',
  frontTitle: 'M3.75 3.75h11.5a3 3 0 0 1 3 3H.75a3 3 0 0 1 3-3Z',
} as const;

// 叠着的两张卡：后一张在前一张周围挖掉一圈（3 宽的描边），两张之间隔一道缝
const STACK_MASK_AREA = { x: -2, y: -2, width: 26, height: 20 } as const;
const STACK_GAP_STROKE = 3;

function StackMask(): ReactNode {
  return (
    <mask id={DEF_IDS.stackMask} maskUnits={USER_SPACE} {...STACK_MASK_AREA}>
      <rect className={styles.maskKeep} {...STACK_MASK_AREA} />
      <path className={styles.maskCut} d={FRAME_PATHS.front} strokeWidth={STACK_GAP_STROKE} />
    </mask>
  );
}

/**
 * 完整版图标和带数字的框要用的渐变、遮罩，在页面根上挂一份（外壳挂，插件不挂）。没挂时完整版的线画不出颜色。
 */
export function IconDefs(): ReactNode {
  return (
    <svg className={styles.defs} width={0} height={0} aria-hidden>
      <defs>
        {VERTICAL_GRADIENTS.map((spec) => (
          <VerticalGradient key={spec.id} spec={spec} />
        ))}
        <radialGradient {...BEAD_ATTRIBUTES}>
          <stop offset={GRADIENT_TOP} style={stopStyle('on-tile')} />
          <stop offset={BEAD_MIDDLE} style={stopStyle('icon-bead-mid')} />
          <stop offset={GRADIENT_BOTTOM} style={stopStyle('icon-bead-low')} />
        </radialGradient>
        <StackMask />
      </defs>
    </svg>
  );
}

/** 带数字的框的种类：卡片、n 张叠着、小地图（图标规范第 6 节）。缩放框跟侧边栏的画布工具段一起做。 */
export type IconFrameKind = 'cards' | 'stacked' | 'minimap';

// 数字过 99 写「99+」
const MAX_SHOWN_COUNT = 99;
const FRAME_WIDTH = 22;
const FRAME_HEIGHT = 16;
const FRAME_VIEW_BOX = `0 0 ${FRAME_WIDTH} ${FRAME_HEIGHT}`;
// 小地图：银边，三张彩色小卡，一块视野
const MAP_EDGE_STROKE = 1.3;
const MAP_VIEW_STROKE = 0.6;
const MAP_CARDS: readonly (SVGProps<SVGRectElement> & { readonly key: string })[] = [
  { key: 'first', className: styles.mapCardFirst, x: 13.6, y: 4, width: 4.4, height: 3, rx: 0.9 },
  {
    key: 'second',
    className: styles.mapCardSecond,
    x: 13.6,
    y: 8.4,
    width: 4.4,
    height: 3.6,
    rx: 0.9,
  },
  {
    key: 'third',
    className: styles.mapCardThird,
    x: 4.25,
    y: 10.7,
    width: 5.6,
    height: 1.8,
    rx: 0.8,
  },
];
const MAP_VIEW_BOX: SVGProps<SVGRectElement> = {
  x: 4.25,
  y: 4.25,
  width: 7.5,
  height: 5,
  rx: 1.25,
};

function frameCountText(count: number): string {
  return count > MAX_SHOWN_COUNT ? `${MAX_SHOWN_COUNT}+` : String(count);
}

function CardsFrameBody(): ReactNode {
  return (
    <>
      <path d={FRAME_PATHS.card} fill={urlOf(DEF_IDS.card)} />
      <path d={FRAME_PATHS.cardTitle} fill={urlOf(DEF_IDS.bar)} />
    </>
  );
}

function StackedFrameBody(): ReactNode {
  return (
    <>
      <g mask={urlOf(DEF_IDS.stackMask)}>
        <path d={FRAME_PATHS.back} fill={urlOf(DEF_IDS.cardBack)} />
        <path d={FRAME_PATHS.backTitle} fill={urlOf(DEF_IDS.violet)} />
      </g>
      <path d={FRAME_PATHS.front} fill={urlOf(DEF_IDS.card)} />
      <path d={FRAME_PATHS.frontTitle} fill={urlOf(DEF_IDS.amber)} />
    </>
  );
}

/** 小地图：深色地图、银边、三张彩色小卡、一块视野；亮着时视野变蓝。 */
function MinimapFrameBody(props: { readonly isLit: boolean }): ReactNode {
  return (
    <>
      <path
        d={FRAME_PATHS.card}
        fill={urlOf(DEF_IDS.map)}
        stroke={urlOf(DEF_IDS.frameLine)}
        strokeWidth={MAP_EDGE_STROKE}
      />
      {MAP_CARDS.map(({ key, ...card }) => (
        <rect key={key} {...card} />
      ))}
      <rect
        className={styles.mapView}
        {...MAP_VIEW_BOX}
        fill={urlOf(props.isLit ? DEF_IDS.viewOn : DEF_IDS.view)}
        strokeWidth={MAP_VIEW_STROKE}
      />
    </>
  );
}

const FRAME_BODIES: Readonly<
  Record<IconFrameKind, (props: { readonly isLit: boolean }) => ReactNode>
> = {
  cards: CardsFrameBody,
  stacked: StackedFrameBody,
  minimap: MinimapFrameBody,
};

/**
 * 带数字的框（22 × 16，只有完整版）：卡片 = 白卡身蓝标题条，数字写在卡身上；n 张叠着 = 后一张灰卡紫条、前一张白卡橙条，
 * 数字写在前一张上；小地图 = 深色地图，`isLit` 时视野变蓝、框里发一点蓝光。数字过 99 写「99+」。要页面上挂着
 * {@link IconDefs}。
 */
export function IconFrame(props: {
  readonly kind: IconFrameKind;
  readonly count?: number;
  readonly isLit?: boolean;
}): ReactNode {
  const isLit = props.isLit === true;
  const Body = FRAME_BODIES[props.kind];
  return (
    <span className={styles.frame} data-frame={props.kind} data-lit={isLit} aria-hidden>
      <svg width={FRAME_WIDTH} height={FRAME_HEIGHT} viewBox={FRAME_VIEW_BOX}>
        <Body isLit={isLit} />
      </svg>
      {props.count === undefined ? null : (
        <b className={styles.frameCount}>{frameCountText(props.count)}</b>
      )}
    </span>
  );
}
