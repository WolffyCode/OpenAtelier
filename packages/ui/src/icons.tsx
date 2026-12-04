import {
  BookOpen,
  Bug,
  Calculator,
  CircleAlert,
  Code,
  Database,
  FileText,
  FlaskConical,
  Folder,
  GitBranch,
  Globe,
  LayoutDashboard,
  LayoutGrid,
  Link,
  Maximize2,
  MessagesSquare,
  Minimize2,
  Minus,
  Palette,
  Pencil,
  Pin,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  Settings,
  Shapes,
  Square,
  SquareDashed,
  SquareTerminal,
  Star,
  StickyNote,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

// 图标按名字取（卡片类型、页签、画布都只写图标名）。只收用得到的这些，整套图标打进包里太大；
// 以后插件要用新图标，在这里加
const ICONS: Readonly<Record<string, LucideIcon>> = {
  'book-open': BookOpen,
  bug: Bug,
  calculator: Calculator,
  'circle-alert': CircleAlert,
  code: Code,
  database: Database,
  'file-text': FileText,
  'flask-conical': FlaskConical,
  folder: Folder,
  'git-branch': GitBranch,
  globe: Globe,
  'layout-dashboard': LayoutDashboard,
  'layout-grid': LayoutGrid,
  link: Link,
  'maximize-2': Maximize2,
  'messages-square': MessagesSquare,
  'minimize-2': Minimize2,
  minus: Minus,
  palette: Palette,
  pencil: Pencil,
  pin: Pin,
  plus: Plus,
  rocket: Rocket,
  'rotate-ccw': RotateCcw,
  save: Save,
  settings: Settings,
  shapes: Shapes,
  square: Square,
  'square-dashed': SquareDashed,
  'square-terminal': SquareTerminal,
  star: Star,
  'sticky-note': StickyNote,
  'trash-2': Trash2,
  'triangle-alert': TriangleAlert,
  x: X,
};

const DEFAULT_ICON_SIZE = 16;
const STROKE_WIDTH = 1.7;

/** 有没有这个名字的图标。 */
export function hasIcon(name: string): boolean {
  return name in ICONS;
}

/** 按名字画一个图标；没有这个名字时画一个方框，并在 `data-missing-icon` 上标出名字。 */
export function Icon(props: { readonly name: string; readonly size?: number }): ReactNode {
  const size = props.size ?? DEFAULT_ICON_SIZE;
  const Glyph = ICONS[props.name];
  if (Glyph === undefined) {
    return (
      <Square size={size} strokeWidth={STROKE_WIDTH} aria-hidden data-missing-icon={props.name} />
    );
  }
  return <Glyph size={size} strokeWidth={STROKE_WIDTH} aria-hidden />;
}
