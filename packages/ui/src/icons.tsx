import {
  Anchor,
  ArrowRight,
  Blocks,
  BookOpen,
  Bookmark,
  Bot,
  Braces,
  Bug,
  Calculator,
  Calendar,
  ChartLine,
  Check,
  ChevronDown,
  CircleAlert,
  Cloud,
  Code,
  Container,
  CopyPlus,
  Ellipsis,
  Cpu,
  Database,
  FileCode,
  FileText,
  FlaskConical,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  GitMerge,
  GitPullRequest,
  Globe,
  House,
  Kanban,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  Link,
  ListTodo,
  Locate,
  Maximize2,
  MessagesSquare,
  Minimize2,
  Minus,
  Monitor,
  MousePointerClick,
  Network,
  NotebookPen,
  Package,
  Palette,
  Pencil,
  Pin,
  Play,
  Plus,
  Puzzle,
  Rocket,
  RotateCcw,
  Save,
  Search,
  Server,
  Settings,
  Shapes,
  Smartphone,
  Sparkles,
  Square,
  SquareDashed,
  SquareTerminal,
  Star,
  StickyNote,
  Table,
  Trash2,
  TriangleAlert,
  Workflow,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

// 图标按名字取（卡片类型、页签、画布都只写图标名）。只收用得到的这些，整套图标打进包里太大；
// 以后插件要用新图标，在这里加
const ICONS: Readonly<Record<string, LucideIcon>> = {
  anchor: Anchor,
  'arrow-right': ArrowRight,
  blocks: Blocks,
  'book-open': BookOpen,
  bookmark: Bookmark,
  bot: Bot,
  braces: Braces,
  bug: Bug,
  calculator: Calculator,
  calendar: Calendar,
  'chart-line': ChartLine,
  check: Check,
  'chevron-down': ChevronDown,
  'circle-alert': CircleAlert,
  cloud: Cloud,
  code: Code,
  container: Container,
  'copy-plus': CopyPlus,
  ellipsis: Ellipsis,
  cpu: Cpu,
  database: Database,
  'file-code': FileCode,
  'file-text': FileText,
  'flask-conical': FlaskConical,
  folder: Folder,
  'folder-open': FolderOpen,
  'git-branch': GitBranch,
  'git-commit-horizontal': GitCommitHorizontal,
  'git-fork': GitFork,
  'git-merge': GitMerge,
  'git-pull-request': GitPullRequest,
  globe: Globe,
  house: House,
  kanban: Kanban,
  layers: Layers,
  'layout-dashboard': LayoutDashboard,
  'layout-grid': LayoutGrid,
  lightbulb: Lightbulb,
  link: Link,
  'list-todo': ListTodo,
  locate: Locate,
  'maximize-2': Maximize2,
  'messages-square': MessagesSquare,
  'minimize-2': Minimize2,
  minus: Minus,
  monitor: Monitor,
  'mouse-pointer-click': MousePointerClick,
  network: Network,
  'notebook-pen': NotebookPen,
  package: Package,
  palette: Palette,
  pencil: Pencil,
  pin: Pin,
  play: Play,
  plus: Plus,
  puzzle: Puzzle,
  rocket: Rocket,
  'rotate-ccw': RotateCcw,
  save: Save,
  search: Search,
  server: Server,
  settings: Settings,
  shapes: Shapes,
  smartphone: Smartphone,
  sparkles: Sparkles,
  square: Square,
  'square-dashed': SquareDashed,
  'square-terminal': SquareTerminal,
  star: Star,
  'sticky-note': StickyNote,
  table: Table,
  'trash-2': Trash2,
  'triangle-alert': TriangleAlert,
  workflow: Workflow,
  wrench: Wrench,
  x: X,
};

const DEFAULT_ICON_SIZE = 16;
// 线宽按屏幕像素算（absoluteStrokeWidth），不跟着图标缩放：同一套图标画成 14、16、20 像素，线条一样粗。
// 大图标粗一档，照 openidea 侧边栏 20 像素图标的 1.5；需求 0012
const LARGE_ICON_SIZE = 20;
const LARGE_STROKE_PX = 1.5;
const STROKE_PX = 1.25;

/** 有没有这个名字的图标。 */
export function hasIcon(name: string): boolean {
  return name in ICONS;
}

/** 按名字画一个图标；没有这个名字时画一个方框，并在 `data-missing-icon` 上标出名字。 */
export function Icon(props: { readonly name: string; readonly size?: number }): ReactNode {
  const size = props.size ?? DEFAULT_ICON_SIZE;
  const strokeWidth = size >= LARGE_ICON_SIZE ? LARGE_STROKE_PX : STROKE_PX;
  const Glyph = ICONS[props.name];
  if (Glyph === undefined) {
    return (
      <Square
        size={size}
        strokeWidth={strokeWidth}
        absoluteStrokeWidth
        aria-hidden
        data-missing-icon={props.name}
      />
    );
  }
  return <Glyph size={size} strokeWidth={strokeWidth} absoluteStrokeWidth aria-hidden />;
}
