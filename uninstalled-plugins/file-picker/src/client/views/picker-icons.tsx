// 选择器自己的一套图标，照效果稿：左栏、工具栏用的线条图标，每一项的小图标，图标视图里的大图标（文件夹实心浅蓝，
// 文件画成一页纸、底下写扩展名）。后台给得了时每一项用系统里的真实图标（需求 0070），这套是给不了时的样子。
// V1 不传文件内容，不做缩略图
import { joinClassNames } from '@openatelier/ui';
import type { FsEntry } from '@openatelier/sdk';
import type { ReactNode } from 'react';
import type { EntryImage } from '../models/entry-icons.ts';
import { extensionOf, type EntryLook } from './entry-text.ts';
import styles from './picker.module.css';

// 线条图标按 24×24 画，照 Lucide（ISC 许可）；圆角矩形、圆都写成路径
const GLYPHS = {
  folder: [
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  ],
  file: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4'],
  doc: [
    'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z',
    'M14 2v4a2 2 0 0 0 2 2h4M8 13h8M8 17h6',
  ],
  img: [
    'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
    'M7 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    'm21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21',
  ],
  app: ['M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5z', 'M8 12h8M12 8v8'],
  arc: [
    'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
    'M12 3v4M12 9v2M12 13v2M10 17h4v3h-4z',
  ],
  home: ['M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
  desktop: [
    'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'M8 21h8M12 17v4',
  ],
  download: ['M12 3v12M7 10l5 5 5-5M5 21h14'],
  clock: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0', 'M12 7v5l3 2'],
  disk: [
    'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z',
    'M6 14h.01M10 14h.01',
  ],
  laptop: [
    'M5.5 4h13a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 13.5v-8A1.5 1.5 0 0 1 5.5 4z',
    'M2 19h20',
  ],
  code: ['m16 18 6-6-6-6M8 6l-6 6 6 6'],
  back: ['m15 18-6-6 6-6'],
  forward: ['m9 18 6-6-6-6'],
  up: ['m18 15-6-6-6 6'],
  down: ['m6 9 6 6 6-6'],
  chevron: ['m9 18 6-6-6-6'],
  list: ['M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'],
  grid: [
    'M4.5 3h4A1.5 1.5 0 0 1 10 4.5v4A1.5 1.5 0 0 1 8.5 10h-4A1.5 1.5 0 0 1 3 8.5v-4A1.5 1.5 0 0 1 4.5 3z',
    'M15.5 3h4A1.5 1.5 0 0 1 21 4.5v4a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 14 8.5v-4A1.5 1.5 0 0 1 15.5 3z',
    'M4.5 14h4a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 8.5 21h-4A1.5 1.5 0 0 1 3 19.5v-4A1.5 1.5 0 0 1 4.5 14z',
    'M15.5 14h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-4a1.5 1.5 0 0 1 1.5-1.5z',
  ],
  columns: [
    'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'M9 4v16M15 4v16',
  ],
  sort: ['M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4'],
  search: ['M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0', 'm20 20-3.6-3.6'],
  close: ['M18 6 6 18M6 6l12 12'],
  eye: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
  eyeOff: [
    'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6',
    'M9.9 9.9a3 3 0 0 0 4.2 4.2',
  ],
  lock: [
    'M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z',
    'M8 11V7a4 4 0 0 1 8 0v4',
  ],
  link: ['M7 17 17 7M9 7h8v8'],
  alert: [
    'm21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3',
    'M12 9v4M12 17h.01',
  ],
  offline: [
    'M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2-1.4M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8a15 15 0 0 0-11.3-3.8M12 20h.01',
  ],
  check: ['M20 6 9 17l-5-5'],
  cloud: ['M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/** 线条图标的名字。 */
export type GlyphName = keyof typeof GLYPHS;

/** 线条图标的名字，写成常量用（界面里不写字面量）。 */
export const GLYPH = {
  folder: 'folder',
  file: 'file',
  doc: 'doc',
  img: 'img',
  app: 'app',
  arc: 'arc',
  home: 'home',
  desktop: 'desktop',
  download: 'download',
  clock: 'clock',
  disk: 'disk',
  laptop: 'laptop',
  code: 'code',
  back: 'back',
  forward: 'forward',
  up: 'up',
  down: 'down',
  chevron: 'chevron',
  list: 'list',
  grid: 'grid',
  columns: 'columns',
  sort: 'sort',
  search: 'search',
  close: 'close',
  eye: 'eye',
  eyeOff: 'eyeOff',
  lock: 'lock',
  link: 'link',
  alert: 'alert',
  offline: 'offline',
  check: 'check',
  cloud: 'cloud',
} as const satisfies { readonly [Name in GlyphName]: Name };

const GLYPH_VIEW_BOX = '0 0 24 24';
const TILE_VIEW_BOX = '0 0 52 46';
const MAX_EXTENSION_LETTERS = 4;
const TILE_EXTENSION_X = 25.5;
const TILE_EXTENSION_Y = 39.5;
const CENTERED = 'middle';
// 真实图标只是装饰：名字就写在旁边
const DECORATIVE_ALT = '';
// 新建时那一项还没建到盘上，没有真实图标
const NOT_ON_DISK: EntryImage = 'glyph';
const FOLDER_LOOK: EntryLook = 'dir';

const ICON_OF_LOOK: Readonly<Record<EntryLook, GlyphName>> = {
  dir: 'folder',
  img: 'img',
  md: 'doc',
  doc: 'doc',
  app: 'app',
  arc: 'arc',
  file: 'file',
  bad: 'alert',
};

const LOOK_CLASS: Readonly<Record<EntryLook, string | undefined>> = {
  dir: styles.lookDir,
  img: styles.lookImg,
  md: styles.lookMd,
  doc: styles.lookDoc,
  app: styles.lookApp,
  arc: styles.lookArc,
  file: styles.lookFile,
  bad: styles.lookBad,
};

/** 一个线条图标。 */
export function Glyph(props: {
  readonly name: GlyphName;
  readonly className?: string | undefined;
}): ReactNode {
  return (
    <svg viewBox={GLYPH_VIEW_BOX} className={joinClassNames(styles.glyph, props.className)}>
      {GLYPHS[props.name].map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  );
}

/** 没权限的带锁；链接只在画线条图标时带箭头（系统的图标自己带小箭头）；都没有时不画。 */
function badgeOf(entry: FsEntry, image: EntryImage): GlyphName | undefined {
  if (!entry.readable) {
    return 'lock';
  }
  const isLink = entry.kind === 'symlink';
  return isLink && image === 'glyph' ? 'link' : undefined;
}

/** 系统给的真实图标。不让拖：拖的是整行。 */
function RealIcon(props: {
  readonly url: string;
  readonly className: string | undefined;
}): ReactNode {
  return <img src={props.url} alt={DECORATIVE_ALT} draggable={false} className={props.className} />;
}

/** 一行前面的小图标本身：真实图标、线条图标，或者还在问时空着。 */
function SmallArt(props: { readonly look: EntryLook; readonly image: EntryImage }): ReactNode {
  const { image } = props;
  if (image === 'pending') {
    return null;
  }
  if (image === 'glyph') {
    return <Glyph name={ICON_OF_LOOK[props.look]} />;
  }
  return <RealIcon url={image.url} className={styles.entryImage} />;
}

/**
 * 列表、分栏、搜索结果里每一项前面的小图标：`image` 是后台给的真实图标，不给时（新建着的那一项）画线条图标，
 * 按种类上色；角上是锁或链接的小标记。
 */
export function EntryIcon(props: {
  readonly entry: FsEntry;
  readonly look: EntryLook;
  readonly image?: EntryImage;
}): ReactNode {
  const image = props.image ?? NOT_ON_DISK;
  const badge = badgeOf(props.entry, image);
  return (
    <span className={joinClassNames(styles.entryIcon, LOOK_CLASS[props.look])}>
      <SmallArt look={props.look} image={image} />
      {badge === undefined ? null : (
        <span className={styles.entryBadge}>
          <Glyph name={badge} />
        </span>
      )}
    </span>
  );
}

/** 只知道是目录的一项（后台建议的别处的目录、打的路径下面的子目录）前面的小图标。 */
export function FolderIcon(props: { readonly image: EntryImage }): ReactNode {
  return (
    <span className={joinClassNames(styles.entryIcon, LOOK_CLASS[FOLDER_LOOK])}>
      <SmallArt look={FOLDER_LOOK} image={props.image} />
    </span>
  );
}

/** 分栏预览里的大图标：真实图标的大图；画线条图标时跟小图标同一个样子，放大。 */
export function PreviewIcon(props: {
  readonly look: EntryLook;
  readonly image: EntryImage;
}): ReactNode {
  const { image } = props;
  if (typeof image === 'object') {
    return (
      <span className={styles.previewIcon}>
        <RealIcon url={image.url} className={styles.previewImage} />
      </span>
    );
  }
  return (
    <span className={joinClassNames(styles.previewIcon, LOOK_CLASS[props.look])}>
      {image === 'glyph' ? <Glyph name={ICON_OF_LOOK[props.look]} /> : null}
    </span>
  );
}

function BigFolder(): ReactNode {
  return (
    <svg viewBox={TILE_VIEW_BOX} className={styles.tileArt}>
      <path className={styles.folderBack} d={FOLDER_BACK} />
      <path className={styles.folderFront} d={FOLDER_FRONT} />
    </svg>
  );
}

const FOLDER_BACK = 'M3 7a3 3 0 0 1 3-3h13l4 4h23a3 3 0 0 1 3 3v29a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z';
const FOLDER_FRONT = 'M3 14a2 2 0 0 1 2-2h42a2 2 0 0 1 2 2v26a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z';
const PAGE = 'M12 2h19l10 10v30a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z';
const PAGE_FOLD = 'M31 2v8a2 2 0 0 0 2 2h8z';
const APP_TILE = 'M18 2h16a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H18a9 9 0 0 1-9-9V11a9 9 0 0 1 9-9z';
const APP_CROSS = 'M19 19h14M26 12v14';
const IMAGE_SUN = 'M18 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0';
const IMAGE_HILLS = 'M14 30l7-7 5 5 4-4 8 8z';
const ALERT_MARK = 'M26 12v9M26 26h.01';
const TEXT_LINES = 'M17 15h18M17 20h18M17 25h12';

function PageMark(props: { readonly look: EntryLook }): ReactNode {
  if (props.look === 'img') {
    return (
      <>
        <path className={styles.pageTint} d={IMAGE_SUN} />
        <path className={styles.pageTint} d={IMAGE_HILLS} />
      </>
    );
  }
  if (props.look === 'bad') {
    return <path className={styles.pageAlert} d={ALERT_MARK} />;
  }
  return <path className={styles.pageLines} d={TEXT_LINES} />;
}

function BigFile(props: { readonly entry: FsEntry; readonly look: EntryLook }): ReactNode {
  const extension = extensionOf(props.entry.name).toUpperCase().slice(0, MAX_EXTENSION_LETTERS);
  if (props.look === 'app') {
    return (
      <svg viewBox={TILE_VIEW_BOX} className={joinClassNames(styles.tileArt, LOOK_CLASS.app)}>
        <path className={styles.pageTint} d={APP_TILE} />
        <path className={styles.appCross} d={APP_CROSS} />
      </svg>
    );
  }
  return (
    <svg viewBox={TILE_VIEW_BOX} className={joinClassNames(styles.tileArt, LOOK_CLASS[props.look])}>
      <path className={styles.page} d={PAGE} />
      <path className={styles.pageFold} d={PAGE_FOLD} />
      <PageMark look={props.look} />
      {extension === '' ? null : (
        <text
          className={styles.pageExtension}
          x={TILE_EXTENSION_X}
          y={TILE_EXTENSION_Y}
          textAnchor={CENTERED}
        >
          {extension}
        </text>
      )}
    </svg>
  );
}

function TileArt(props: {
  readonly entry: FsEntry;
  readonly look: EntryLook;
  readonly image: EntryImage;
}): ReactNode {
  const { image } = props;
  if (image === 'pending') {
    return null;
  }
  if (image !== 'glyph') {
    return <RealIcon url={image.url} className={styles.tileImage} />;
  }
  return props.look === 'dir' ? <BigFolder /> : <BigFile entry={props.entry} look={props.look} />;
}

/**
 * 图标视图里一格的大图标：后台给的真实图标；画线条图标时文件夹实心浅蓝，文件是一页纸、底下写扩展名。
 * 角上是锁或链接的小标记。
 */
export function TileIcon(props: {
  readonly entry: FsEntry;
  readonly look: EntryLook;
  readonly image?: EntryImage;
}): ReactNode {
  const image = props.image ?? NOT_ON_DISK;
  const badge = badgeOf(props.entry, image);
  return (
    <span className={styles.tileIcon}>
      <TileArt entry={props.entry} look={props.look} image={image} />
      {badge === undefined ? null : (
        <span className={styles.tileBadge}>
          <Glyph name={badge} />
        </span>
      )}
    </span>
  );
}
